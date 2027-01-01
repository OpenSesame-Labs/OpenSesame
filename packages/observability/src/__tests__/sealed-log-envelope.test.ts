import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, onTestFinished } from "vitest";
import envelopeVectors from "../../../../spec/conformance/sealed-log-envelope-vectors.json" with {
  type: "json",
};
import vectors from "../../../../spec/conformance/sealed-log-vectors.json" with {
  type: "json",
};
import {
  SEALED_LINE_PREFIX,
  SealedLogFile,
  UNREADABLE,
  createSealedLogDestination,
  loadLogKey,
  openLogLine,
  readSealedTail,
  sealExistingLog,
  sealLogLine,
} from "../sealed-log.js";

function tempDir() {
  const folder = mkdtempSync(join(tmpdir(), "log-envelope-"));
  onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
  return folder;
}
function legacyLine() {
  const legacy = vectors.lines[0];
  if (!legacy) throw new Error("missing conformance fixture");
  return legacy;
}

it("binds envelopes to the trusted key namespace even when customer root bytes match", () => {
  const dir = tempDir();
  const a = join(dir, "customer-a.key");
  const b = join(dir, "customer-b.key");
  writeFileSync(a, vectors.key);
  writeFileSync(b, vectors.key);
  const first = loadLogKey(a);
  const second = loadLogKey(b);
  const sealed = sealLogLine(first, "customer A private line");
  expect(openLogLine(loadLogKey(a), sealed)).toBe("customer A private line");
  expect(openLogLine(second, sealed)).toBeNull();
  const encoded = Buffer.from(sealed.slice(5), "base64url");
  const again = Buffer.from(
    sealLogLine(first, "customer A private line").slice(5),
    "base64url",
  );
  expect(encoded.subarray(24, 72)).not.toEqual(again.subarray(24, 72));
  expect(openLogLine(first, `${sealed}=`)).toBeNull();
  const log = join(dir, "customer-b.log");
  writeFileSync(log, `${sealed}\n`);
  expect(readSealedTail(log, second, 1)).toEqual([UNREADABLE]);
  expect(() => sealExistingLog(log, second)).toThrow();
  expect(readFileSync(log, "utf8")).toBe(`${sealed}\n`);
});
it("upgrades legacy direct-key lines without changing their plaintext", () => {
  const log = join(tempDir(), "service.log");
  const path = `${log}.key`;
  writeFileSync(path, vectors.key);
  const legacy = legacyLine();
  writeFileSync(log, `${legacy.sealed}\n`);
  const key = loadLogKey(path);
  expect(sealExistingLog(log, key)).toBe(1);
  expect(readFileSync(log, "utf8")).toMatch(/^osl2\./u);
  expect(readSealedTail(log, key, 1)).toEqual([legacy.plain]);
  expect(sealExistingLog(log, key)).toBe(0);
});
it("refuses missing roots and unsupported sealed versions across rotated generations", () => {
  const log = join(tempDir(), "service.log");
  writeFileSync(`${log}.64`, "osl9.not-a-supported-envelope\n");
  expect(() => createSealedLogDestination(log)).toThrow(/key is missing/u);
  expect(existsSync(`${log}.key`)).toBe(false);
  writeFileSync(`${log}.key`, vectors.key);
  expect(() => createSealedLogDestination(log)).toThrow(/cannot be opened/u);
  expect(readSealedTail(`${log}.64`, loadLogKey(`${log}.key`), 1)).toEqual([
    UNREADABLE,
  ]);
});

it.each(envelopeVectors.lines)(
  "opens the shared envelope vector: $plain",
  (vector) => {
    const key = Uint8Array.from(Buffer.from(envelopeVectors.key, "hex"));
    expect(openLogLine(key, vector.sealed)).toBe(vector.plain);
  },
);

it("refuses oversized sealed input before decoding", () => {
  const key = new Uint8Array(32).fill(7);
  expect(openLogLine(key, `osl2.${"A".repeat(32 * 1024 * 1024)}`)).toBeNull();
});

it("refuses direct append construction under a replacement root", () => {
  const log = join(tempDir(), "service.log");
  const first = new Uint8Array(32).fill(7);
  const original = `${sealLogLine(first, "retained customer event")}\n`;
  writeFileSync(log, original);
  expect(() => new SealedLogFile(log, new Uint8Array(32).fill(8))).toThrow(
    /cannot be opened/u,
  );
  expect(readFileSync(log, "utf8")).toBe(original);
});

it.each(["", ".64"])(
  "does not mint a root for whitespace-prefixed ciphertext in generation %s",
  (suffix) => {
    const log = join(tempDir(), "service.log");
    const legacy = legacyLine();
    const original = `  \t${legacy.sealed}  \n`;
    writeFileSync(`${log}${suffix}`, original);
    expect(() => createSealedLogDestination(log)).toThrow(/key is missing/u);
    expect(existsSync(`${log}.key`)).toBe(false);
    expect(readFileSync(`${log}${suffix}`, "utf8")).toBe(original);
  },
);
it("classifies whitespace-prefixed legacy and current envelopes without double encryption", () => {
  const log = join(tempDir(), "service.log");
  writeFileSync(`${log}.key`, vectors.key);
  const key = loadLogKey(`${log}.key`);
  const legacy = legacyLine();
  const current = sealLogLine(key, "current customer line");
  writeFileSync(log, `  ${legacy.sealed}  \n  ${current}  \n`);
  expect(readSealedTail(log, key, 2)).toEqual([
    legacy.plain,
    "current customer line",
  ]);
  expect(sealExistingLog(log, key)).toBe(1);
  expect(readSealedTail(log, key, 2)).toEqual([
    legacy.plain,
    "current customer line",
  ]);
  expect(sealExistingLog(log, key)).toBe(0);
});

/** A sealed 21-character envelope is 184 bytes with its newline: two fit under 400. */
const sharedKey = new Uint8Array(32).fill(7);
const writer = (log: string) =>
  new SealedLogFile(log, sharedKey, { maxBytes: 400, keep: 3 });
const LINE = "xxxxxxxxxxxxxxxxxxxx";

function opened(path: string): string[] {
  return readFileSync(path, "utf8")
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => openLogLine(sharedKey, line) ?? "[unreadable]");
}

describe("several writers on one sealed log path", () => {
  it("never writes to a generation another process rotated away", () => {
    const log = join(tempDir(), "shared.log");
    const a = writer(log);
    const b = writer(log);
    a.append(`${LINE}1`);
    a.append(`${LINE}2`);
    a.append(`${LINE}3`);
    b.append("from b");
    expect(opened(log)).toEqual([`${LINE}3`, "from b"]);
    expect(opened(`${log}.1`)).toEqual([`${LINE}1`, `${LINE}2`]);
  });

  it("judges rotation on the real size, not a stale count", () => {
    const log = join(tempDir(), "shared.log");
    const a = writer(log);
    const b = writer(log);
    b.append(`${LINE}1`);
    b.append(`${LINE}2`);
    a.append(`${LINE}3`);
    b.append(`${LINE}4`);
    expect(opened(log)).toEqual([`${LINE}3`, `${LINE}4`]);
    expect(existsSync(`${log}.2`)).toBe(false);
  });

  it("recreates a removed file owner-only and never throws into the logger", () => {
    const folder = tempDir();
    const log = join(folder, "shared.log");
    const file = writer(log);
    file.append("before");
    const before = process.umask(0);
    try {
      rmSync(log);
      file.append("after");
      expect(statSync(log).mode & 0o777).toBe(0o600);
      expect(opened(log)).toEqual(["after"]);
      rmSync(folder, { recursive: true, force: true });
      expect(() => file.append("nowhere to go")).not.toThrow();
    } finally {
      process.umask(before);
    }
  });
});

describe("sealing what an older build left", () => {
  it("seals every rotated generation, scrubbed, owner-only and idempotently", () => {
    const log = join(tempDir(), "daemon.log");
    writeFileSync(log, "live line\n");
    writeFileSync(
      `${log}.1`,
      "older\nfailed: https://h.example/x#token=abc123\n",
    );
    writeFileSync(`${log}.2`, "oldest\n");
    expect(sealExistingLog(log, sharedKey)).toBe(4);
    for (const path of [log, `${log}.1`, `${log}.2`]) {
      const raw = readFileSync(path, "utf8");
      expect(raw).not.toMatch(/line|older|abc123/);
      for (const line of raw.trim().split("\n")) {
        expect(line.startsWith(SEALED_LINE_PREFIX)).toBe(true);
      }
      expect(statSync(path).mode & 0o777).toBe(0o600);
    }
    expect(opened(`${log}.1`)[1]).not.toContain("abc123");
    expect(sealExistingLog(log, sharedKey)).toBe(0);
  });
});
