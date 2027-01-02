import fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { keepBrowserOutput } from "./browser-output.mjs";
import {
  browserResourceSnapshot,
  crashResourceRecorder,
} from "./browser-resource-diagnostics.mjs";

const crashLine =
  "2026-10-11T05:46:01.000Z pw:browser [pid=42][err] WebProcess CRASHED\n";

function output() {
  const dir = fs.mkdtempSync(join(tmpdir(), "browser-output-"));
  const file = join(dir, "browsers.log");
  // The driver keeps its log open for its lifetime. Close only this test's writer.
  const open = vi.spyOn(fs, "openSync");
  onTestFinished(() => {
    const index = open.mock.calls.findIndex(
      ([name, mode]) => name === file && mode === "w",
    );
    const writer = open.mock.results[index];
    open.mockRestore();
    if (writer?.type === "return") fs.closeSync(writer.value);
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const passed = vi.fn(() => true);
  const stream = { write: passed };
  keepBrowserOutput(file, stream);
  return { file, passed, stream };
}

it("a browser's lines go to the file, the walk's stay on the stream", () => {
  const { file, passed, stream } = output();
  const first = "PASS chromium>webkit a sealed request code\n";
  const last = "\n1 failure(s):\n";
  stream.write(first);
  stream.write(Buffer.from(crashLine));
  stream.write(last);
  const lines = passed.mock.calls.map(([line]) => String(line));
  expect(lines).toStrictEqual([first, last]);
  expect(fs.readFileSync(file, "utf8")).toBe(crashLine);
});

it("a diverted line still answers its callback, in either position", () => {
  const { stream } = output();
  const answered = vi.fn();
  expect(stream.write(crashLine, answered)).toBe(true);
  stream.write(crashLine, "utf8", answered);
  expect(answered).toHaveBeenCalledTimes(2);
});

it("with no browser line nothing is written", () => {
  const { file, passed, stream } = output();
  stream.write("PASS webkit>webkit ending dropped the value\n");
  expect(passed).toHaveBeenCalledTimes(1);
  expect(fs.existsSync(file)).toBe(false);
});

const prefix = "/sys/fs/cgroup/memory.";
const eventNames = ["low", "high", "max", "oom", "oom_kill", "oom_group_kill"];
const events = (value) =>
  Object.fromEntries(eventNames.map((name) => [name, value]));

function expectUnknown(inputs, forbidden) {
  const snapshot = browserResourceSnapshot(inputs);
  expect(snapshot).toEqual({
    memoryCurrentBytes: "unknown",
    memoryPeakBytes: "unknown",
    memoryEvents: events("unknown"),
    sharedMemory: { totalBytes: "unknown", availableBytes: "unknown" },
  });
  expect(JSON.stringify(snapshot)).not.toMatch(forbidden);
}

describe("numeric browser crash evidence", () => {
  it("records actual zero counters and only the fixed cgroup and shared-memory inputs", () => {
    const counters =
      "low 0\nhigh 2\nmax 3\noom 0\noom_kill 0\noom_group_kill 0\n";
    const files = new Map([
      [`${prefix}current`, "1024\n"],
      [`${prefix}peak`, "4096\n"],
      [`${prefix}events`, counters],
    ]);
    const readText = vi.fn((path) => files.get(path));
    const filesystem = vi.fn(() => ({ blocks: 16n, bavail: 4n, bsize: 4096n }));
    const snapshot = browserResourceSnapshot({ readText, filesystem });
    const reads = [...files.keys()].map((path) => [path, "utf8"]);
    expect(readText.mock.calls).toEqual(reads);
    expect(filesystem).toHaveBeenCalledTimes(1);
    expect(filesystem).toHaveBeenCalledWith("/dev/shm", { bigint: true });
    expect(snapshot).toEqual({
      memoryCurrentBytes: 1024,
      memoryPeakBytes: 4096,
      memoryEvents: { ...events(0), high: 2, max: 3 },
      sharedMemory: { totalBytes: 65536, availableBytes: 16384 },
    });
  });

  it("keeps missing or inaccessible readings unknown and never emits the failure text", () => {
    const unavailable = () => {
      throw new Error("private filesystem detail");
    };
    const missing = { readText: unavailable, filesystem: unavailable };
    expectUnknown(missing, /private/);
  });

  it("excludes arbitrary event fields and rejects malformed or imprecise numeric readings", () => {
    const invalid = "oom invalid\nprivate secret\nmax 9007199254740992\n";
    const readText = (path) =>
      path.endsWith("memory.events") ? invalid : "secret-value";
    const filesystem = () => ({
      blocks: 9007199254740992n,
      bavail: -1n,
      bsize: 4096n,
    });
    expectUnknown({ readText, filesystem }, /secret|private|9007199254740992/);
  });
});

describe("page crash resource recording", () => {
  it("retains the crash failure and records before/at-crash snapshots only when invoked", () => {
    const record = vi.fn();
    const crash = crashResourceRecorder(record, () => "webkit fixture");
    expect(record.mock.calls).toEqual([]);
    crash({});
    const [failure, resources] = record.mock.calls;
    expect(failure).toEqual(["PAGE-CRASH", "webkit fixture"]);
    expect(resources[0]).toBe("PAGE-CRASH-RESOURCES");
    const evidence = JSON.parse(resources[1]);
    expect(Object.keys(evidence)).toEqual(["before", "atCrash"]);
    for (const snapshot of Object.values(evidence)) {
      const values = [
        snapshot.memoryCurrentBytes,
        snapshot.memoryPeakBytes,
        ...Object.values(snapshot.memoryEvents),
        ...Object.values(snapshot.sharedMemory),
      ];
      for (const value of values)
        expect(
          value === "unknown" || (Number.isSafeInteger(value) && value >= 0),
        ).toBe(true);
    }
  });
});
