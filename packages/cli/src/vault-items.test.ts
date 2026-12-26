import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { VaultItem } from "@opensesame/vault-core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parseArgs } from "./parse.js";
import { runCli } from "./run.js";
import { releaseVaultKv } from "./vault-kv.js";

interface ItemRun {
  readPassword?: (prompt: string) => Promise<string>;
  writeClipboard?: (text: string) => Promise<void>;
  createShare?: (input: {
    name: string;
    payload: { kind: "text"; name: string; text: string };
  }) => Promise<{ link: string; userCode: string; record: VaultItem }>;
}

const REFUSED = "A password cannot create, seal, or open a vault.";

async function run(argv: string[], stateDir: string, extra: ItemRun = {}) {
  let out = "";
  let err = "";
  const stdout = vi
    .spyOn(process.stdout, "write")
    .mockImplementation((chunk) => {
      out += String(chunk);
      return true;
    });
  const stderr = vi
    .spyOn(process.stderr, "write")
    .mockImplementation((chunk) => {
      err += String(chunk);
      return true;
    });
  try {
    const code = await runCli(argv, { stateDir, ...extra });
    return { code, out, err };
  } finally {
    stdout.mockRestore();
    stderr.mockRestore();
  }
}

describe("opensesame-id vault item commands", () => {
  let stateDir = "";

  afterEach(async () => {
    await releaseVaultKv();
    if (stateDir) await rm(stateDir, { recursive: true, force: true });
  });

  it("parses edit as set and refuses an unknown kind", () => {
    expect(parseArgs(["vault", "edit", "Deploy", "--name", "Next"]).name).toBe(
      "vault-set",
    );
    expect(() => parseArgs(["vault", "new", "drop", "--name", "x"])).toThrow(
      /account, secret, note, or card/,
    );
  });

  it("accepts the legacy login kind as an account", () => {
    for (const word of ["login", "account"]) {
      expect(parseArgs(["vault", "new", word, "--name", "Mail"])).toMatchObject(
        { name: "vault-new", kind: "account" },
      );
    }
  });

  it("refuses to create or open the vault with a password", async () => {
    stateDir = await mkdtemp(join(tmpdir(), "os-vault-cli-"));
    const readPassword = vi.fn(async () => {
      throw new Error("a password prompt is a vault seal");
    });
    for (const argv of [
      ["vault", "new", "secret", "--name", "Deploy key"],
      ["vault", "new", "login", "--name", "Mail", "--username", "alice"],
      ["vault", "list"],
      ["vault", "import", join(stateDir, "export.json")],
      ["vault", "export"],
    ]) {
      const result = await run(argv, stateDir, { readPassword });
      expect(result.code).toBe(1);
      expect(result.err).toContain(REFUSED);
      expect(result.out).toBe("");
    }
    expect(readPassword).not.toHaveBeenCalled();
  });
});
