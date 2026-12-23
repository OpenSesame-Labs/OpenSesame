import { type ChildProcess, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import {
  mkdtemp,
  readFile,
  readdir,
  rm,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FileCheckpointJournal } from "./file-journal.js";
import { acquireLease, createWhole, releaseLease } from "./file-lease.js";

let directory: string;
let lease: string;
let children: ChildProcess[];
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "cua-file-lease-"));
  lease = join(directory, "run.lock");
  children = [];
});
afterEach(async () => {
  vi.restoreAllMocks();
  for (const child of children) child.kill("SIGKILL");
  await rm(directory, { recursive: true, force: true });
});

async function exitedPid(): Promise<number> {
  const child = spawn(process.execPath, ["-e", ""]);
  await once(child, "exit");
  if (child.pid === undefined) throw new Error("No child process started");
  return child.pid;
}

async function winners(contenders: number): Promise<number> {
  const results = await Promise.allSettled(
    Array.from({ length: contenders }, () => acquireLease(lease)),
  );
  return results.filter((result) => result.status === "fulfilled").length;
}

describe("journal lease", () => {
  it("gives one of many simultaneous contenders the lease", async () => {
    expect(await winners(20)).toBe(1);
    expect(await readdir(directory)).toEqual(["run.lock"]);
  });

  it("lets only one contender replace a dead owner's lease", async () => {
    const pid = await exitedPid();
    for (let round = 0; round < 25; round += 1) {
      await writeFile(lease, String(pid));
      expect(await winners(12)).toBe(1);
      expect(await readFile(lease, "utf8")).toMatch(
        new RegExp(`^${process.pid} `),
      );
      expect(await readdir(directory)).toEqual(["run.lock"]);
      await releaseLease(lease);
    }
  });

  it("finishes a takeover whose own contender died part way", async () => {
    const pid = await exitedPid();
    await writeFile(lease, String(pid));
    const tag = createHash("sha256").update(String(pid)).digest("hex");
    await writeFile(`${lease}.${tag.slice(0, 16)}`, String(pid));
    await acquireLease(lease);
    expect(await readdir(directory)).toEqual(["run.lock"]);
  });

  it("respects a live owner that belongs to another user", async () => {
    await writeFile(lease, "4242");
    vi.spyOn(process, "kill").mockImplementation(() => {
      throw Object.assign(new Error("not permitted"), { code: "EPERM" });
    });
    await expect(acquireLease(lease)).rejects.toThrow("holds the run lease");
    expect(await readFile(lease, "utf8")).toBe("4242");
  });

  it("respects a live owner in another process", async () => {
    const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1e6)"]);
    children.push(child);
    await once(child, "spawn");
    await writeFile(lease, String(child.pid));
    await expect(acquireLease(lease)).rejects.toThrow("holds the run lease");
  });

  it.runIf(process.platform === "linux")(
    "replaces a lease whose process number was reused",
    async () => {
      await acquireLease(lease);
      const own = await readFile(lease, "utf8");
      await expect(acquireLease(lease)).rejects.toThrow("holds the run lease");
      await writeFile(lease, own.replace(/ (\S+)\/\d+ /, " $1/1 "));
      await acquireLease(lease);
      expect(await readFile(lease, "utf8")).not.toBe(own);
    },
  );

  it("replaces an empty lease only once it is clearly abandoned", async () => {
    await writeFile(lease, "");
    await expect(acquireLease(lease)).rejects.toThrow("holds the run lease");
    const old = new Date(Date.now() - 120_000);
    await utimes(lease, old, old);
    await acquireLease(lease);
  });

  it("refuses a lease it cannot understand", async () => {
    await writeFile(lease, "not a lease");
    await expect(acquireLease(lease)).rejects.toThrow("lease is invalid");
  });

  it("never exposes a partly written file", async () => {
    const target = join(directory, "whole");
    expect(await createWhole(target, "first")).toBe(true);
    expect(await createWhole(target, "second")).toBe(false);
    expect(await readFile(target, "utf8")).toBe("first");
    expect(await readdir(directory)).toEqual(["whole"]);
  });

  // Each journal derives its own deliberately slow filename tag.
  it("gives journals opened together one shared key", {
    timeout: 30_000,
  }, async () => {
    const journals = await Promise.all(
      Array.from({ length: 12 }, () => FileCheckpointJournal.open(directory)),
    );
    const [writer, ...readers] = journals;
    await writer?.append("run-1", { sequence: 1 });
    for (const reader of readers)
      expect(await reader.load("run-1")).toEqual([{ sequence: 1 }]);
  });
});
