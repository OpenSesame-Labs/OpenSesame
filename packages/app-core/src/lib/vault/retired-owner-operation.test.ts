/** Retired credentials and canary pairing through a locked, real vault store. */
import { parseTotp, totpCode } from "@opensesame/vault-core";
import type { LocalRetiredCommand } from "@opensesame/vault-core/local-vault-security.js";
import { assert, describe, expect, it, onTestFinished, vi } from "vitest";
import {
  OWNER_PASSWORD,
  OWNER_TOTP,
  retiredOwnerFixture,
} from "./retired-owner.fixture.js";

const primary = { kind: "password" as const, secret: OWNER_PASSWORD };
const slot = "tomb/personal/retired-credentials.v2";
const receiver = {
  endpoint: "http://127.0.0.1:18791",
  bindPort: 18791,
  serviceId: "a".repeat(64),
  browserOrigin: "https://owner.example",
};
const pairing = { receiver, action: { kind: "pairing" as const } };

const wrong = { ...primary, secret: "wrong" };
const inspect = { kind: "inspect" } as const;
const enroll = (password: string): LocalRetiredCommand => ({
  kind: "change",
  change: { type: "enroll", password, response: "reject" },
});
const totp = async () => ({
  kind: "totp" as const,
  code: await totpCode(parseTotp(OWNER_TOTP)),
});

async function owner(factors = false) {
  const f = await retiredOwnerFixture(factors);
  onTestFinished(f.dispose);
  const begin = (command: LocalRetiredCommand = inspect) =>
    f.store.beginRetired(primary, command);
  async function complete(command: LocalRetiredCommand = inspect) {
    const started = await begin(command);
    assert(started.kind === "complete", "Unexpected factor");
    return started.result;
  }
  async function challenge() {
    const started = await begin();
    assert(started.kind === "challenge", "Missing configured challenge");
    return started;
  }
  return { ...f, begin, complete, challenge };
}

describe("private retired management", () => {
  it("freshly authenticates, durably enrolls, inspects and removes without unlocking a session", async () => {
    const f = await owner();
    const enrolled = await f.complete(enroll("formerly used credential 7462"));
    expect(enrolled.traps).toHaveLength(1);
    expect(f.records.get(slot)).not.toContain("formerly used credential");
    expect(f.store.getSnapshot().status).toBe("locked");
    expect(f.held).toEqual([]);
    expect(f.closed()).toBeGreaterThanOrEqual(4);
    const inspected = await f.complete();
    expect(f.store.isRetiredResultCurrent(enrolled)).toBe(false);
    expect(inspected.traps).toHaveLength(1);
    const id = inspected.traps[0]?.id;
    assert(id, "Missing enrolled id");
    const removed = await f.complete({
      kind: "change",
      change: { type: "remove", id },
    });
    expect(removed.traps).toEqual([]);
  });
  it("refuses wrong fresh primary and current-credential enrollment", async () => {
    const f = await owner();
    await expect(f.store.beginRetired(wrong, inspect)).rejects.toThrow();
    await expect(f.begin(enroll(OWNER_PASSWORD))).rejects.toThrow();
    expect(f.records.size).toBe(0);
    expect(f.held).toEqual([]);
  });
  it("holds genuine leases through TOTP and refuses authority before factor completion", async () => {
    const f = await owner(true);
    const started = await f.challenge();
    expect(started.routes).toEqual(["totp", "recovery"]);
    expect(f.held).toEqual([
      "opensesame.retired-credentials",
      "opensesame:vault-body:personal",
    ]);
    await expect(f.begin()).rejects.toThrow();
    const result = await started.complete(await totp());
    expect(result.traps).toEqual([]);
    expect(f.held).toEqual([]);
    expect(f.store.getSnapshot().status).toBe("locked");
  });
  it("spends a recovery factor durably and refuses reuse", async () => {
    const f = await owner(true);
    assert(f.recovery, "Missing recovery fixture");
    const factor = { kind: "recovery" as const, code: f.recovery };
    const first = await f.challenge();
    await first.complete(factor);
    const second = await f.challenge();
    await expect(second.complete({ ...factor })).rejects.toThrow();
    expect(f.held).toEqual([]);
  });
  it("lock cancels the original challenge and drains its leases", async () => {
    const f = await owner(true);
    const started = await f.challenge();
    f.store.lock();
    await started.cancel();
    expect(f.held).toEqual([]);
    await expect(
      started.complete({ kind: "totp", code: "123456" }),
    ).rejects.toThrow();
  });
});

it("refuses substituted delivered reader methods and drains original resources", async () => {
  const f = await owner(true);
  const started = await f.challenge();
  const reader = f.deviceReader();
  assert(reader, "Missing delivered device source");
  const read = vi.fn(async () => null);
  Object.defineProperty(reader, "read", { value: read });
  await expect(started.complete(await totp())).rejects.toThrow();
  expect(read).not.toHaveBeenCalled();
  expect(f.held).toEqual([]);
  expect(f.closed()).toBe(3);
  expect(f.records.size).toBe(0);
});

it("issues canary pairing only after fresh primary and registers exact result membership", async () => {
  const f = await owner();
  await expect(f.store.beginCanary(wrong, pairing)).rejects.toThrow();
  expect(f.records.size).toBe(0);
  const started = await f.store.beginCanary(primary, pairing);
  assert(started.kind === "complete");
  const { result } = started;
  assert(result.kind === "pairing", "Genuine owner pairing missing.");
  expect(result.pairing.ownerPublicJwk.kty).toBe("EC");
  expect(f.store.isCanaryResultCurrent(result)).toBe(true);
  expect(f.store.isCanaryResultCurrent({ ...result })).toBe(false);
  expect(f.store.getSnapshot().status).toBe("locked");
  expect(f.held).toEqual([]);
  f.store.lock();
  expect(f.store.isCanaryResultCurrent(result)).toBe(false);
});
it("configured factor challenge gates canary custody creation", async () => {
  const f = await owner(true);
  const started = await f.store.beginCanary(primary, pairing);
  assert(started.kind === "challenge", "Configured canary challenge missing.");
  expect(f.records.size).toBe(0);
  const result = await started.complete(await totp());
  expect(result.kind).toBe("pairing");
  expect(f.held).toEqual([]);
  expect(f.records.size).toBe(1);
});
