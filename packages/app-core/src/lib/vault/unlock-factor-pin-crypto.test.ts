import {
  MAX_PBKDF2_ITERATIONS,
  type PinUnlockRecord,
  VaultCorruptError,
  WrongPasswordError,
  bytesToB64,
  importVaultKey,
  parseTotp,
  totpCode,
} from "@opensesame/vault-core";
import { beforeAll, expect, it, vi } from "vitest";
import { PrfCeremonyError } from "./protection/adapters/webauthn-prf-output.js";
import * as factor from "./unlock-factor-crypto.js";
import * as legacy from "./unlock-methods.js";

const PIN = "48291037";
const randomBytes = () => crypto.getRandomValues(new Uint8Array(32));
const raw = randomBytes();
let pinRecord: PinUnlockRecord;
beforeAll(async () => {
  pinRecord = await factor.wrapVaultKeyWithPin(raw, PIN);
});

it("preserves public wrapper function identity and complete PIN NFKC/KDF semantics", async () => {
  expect(legacy.wrapVaultKeyWithPin).toBe(factor.wrapVaultKeyWithPin);
  expect(legacy.unwrapVaultKeyWithPin).toBe(factor.unwrapVaultKeyWithPin);
  expect(pinRecord.kdf.alg).toBe("PBKDF2-SHA256");
  expect(pinRecord.kdf.iterations).toBe(MAX_PBKDF2_ITERATIONS);
  expect(factor.MIN_PIN_LENGTH).toBe(8);
  expect(factor.MAX_PIN_LENGTH).toBe(64);
  const opened = await legacy.unwrapVaultKeyWithPin(
    pinRecord,
    "４８２９１０３７",
  );
  expect(opened).toEqual(raw);
  opened.fill(0);
  await expect(
    factor.unwrapVaultKeyWithPin(pinRecord, "48291038"),
  ).rejects.toBeInstanceOf(WrongPasswordError);
  expect(() => factor.assertPinPolicy("12345678")).toThrow(/sequential/);
});

it("rejects invalid PIN KDF metadata before an attempted unwrap", async () => {
  const damaged = { ...pinRecord, kdf: { ...pinRecord.kdf, iterations: 0 } };
  await expect(
    factor.unwrapVaultKeyWithPin(damaged, PIN),
  ).rejects.toBeInstanceOf(VaultCorruptError);
});

it("keeps TOTP AES authentication, enrollment defaults and all three skew windows", async () => {
  const now = 1_783_000_000_000;
  const clock = vi.spyOn(Date, "now").mockReturnValue(now);
  try {
    const key = await importVaultKey(raw);
    const secret = "JBSWY3DPEHPK3PXP";
    const gate = await legacy.sealTotpSecret(key, secret);
    expect(gate.digits).toBe(6);
    expect(gate.period).toBe(30);
    expect(await legacy.openTotpSecret(key, gate)).toBe(secret);
    const wrongKey = await importVaultKey(randomBytes());
    await expect(legacy.openTotpSecret(wrongKey, gate)).rejects.toThrow();
    for (const offset of [-1, 0, 1]) {
      const code = await totpCode(parseTotp(secret), now + offset * 30_000);
      await expect(legacy.totpCodeMatches(secret, code)).resolves.toBe(true);
    }
    const outside = await totpCode(parseTotp(secret), now + 2 * 30_000);
    await expect(legacy.totpCodeMatches(secret, outside)).resolves.toBe(false);
    await expect(legacy.totpCodeMatches(secret, "bad-code")).resolves.toBe(
      false,
    );
  } finally {
    clock.mockRestore();
  }
});

it("preserves sealed text UTF-8 without adding TOTP-style normalization", async () => {
  const key = await importVaultKey(raw);
  const text = "Receiver: owner@example.invalid — １２３";
  const sealed = await legacy.sealText(key, text);
  await expect(factor.openText(key, sealed)).resolves.toBe(text);
  expect(legacy.openText).toBe(factor.openText);
  const wrongKey = await importVaultKey(randomBytes());
  await expect(factor.openText(wrongKey, sealed)).rejects.toThrow();
});

it("keeps PRF domain/salt wrapping and typed refusal through public wrappers", async () => {
  const prf = randomBytes().buffer;
  const salt = randomBytes();
  const credentialId = new ArrayBuffer(16);
  const userId = new ArrayBuffer(16);
  const record = await legacy.wrapVaultKeyWithPrf(
    raw,
    prf,
    salt,
    credentialId,
    userId,
  );
  expect(record.prfSaltB64).toBe(bytesToB64(salt));
  expect(record.credentialIdB64).toBe(bytesToB64(new Uint8Array(credentialId)));
  const opened = await factor.unwrapVaultKeyWithPrf(record, prf);
  expect(opened).toEqual(raw);
  opened.fill(0);
  const wrong = prf.slice(0);
  new Uint8Array(wrong)[0] ^= 1;
  await expect(
    factor.unwrapVaultKeyWithPrf(record, wrong),
  ).rejects.toBeInstanceOf(WrongPasswordError);
  await expect(
    factor.wrapVaultKeyWithPrf(
      raw,
      new ArrayBuffer(31),
      salt,
      credentialId,
      userId,
    ),
  ).rejects.toBeInstanceOf(PrfCeremonyError);
  new Uint8Array(prf).fill(0);
  new Uint8Array(wrong).fill(0);
});

it("retains exact passkey credential selection without a preference or ceremony", async () => {
  const prf = randomBytes().buffer;
  const record = await factor.wrapVaultKeyWithPrf(
    raw,
    prf,
    new Uint8Array(32),
    new ArrayBuffer(16),
    new ArrayBuffer(16),
  );
  const peer = { ...record, credentialIdB64: btoa("second-test-credential") };
  const unlocks = { passkey: record, passkeys: [peer] };
  expect(factor.listPasskeyUnlockRecords(unlocks)).toEqual([record, peer]);
  expect(factor.findPasskeyUnlockRecord(unlocks, peer.credentialIdB64)).toBe(
    peer,
  );
  expect(factor.findPasskeyUnlockRecord(unlocks, btoa("absent"))).toBeNull();
  expect(legacy.listPasskeyUnlockRecords).toBe(factor.listPasskeyUnlockRecords);
  new Uint8Array(prf).fill(0);
});
