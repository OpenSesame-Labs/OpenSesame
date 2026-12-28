import { overlapCast } from "@opensesame/os-domain";
import {
  type PasskeyUnlockRecord,
  type VaultHeader,
  bytesToB64,
  openVaultBody,
  readVaultFile,
  summarizeVaultBody,
} from "@opensesame/vault-core";
import { vi } from "vitest";
import type { VaultStore } from "./store.js";
import { unlockMethodsSeams, unwrapVaultKeyWithPrf } from "./unlock-methods.js";

/** Stand in for the authenticator only. The store mints and wraps each vault key. */
export function installTestPasskeys(
  credentials = new Map<string, Uint8Array<ArrayBuffer>>(),
) {
  function answer(record: PasskeyUnlockRecord) {
    const secret = credentials.get(record.credentialIdB64);
    if (!secret)
      throw new DOMException("No matching passkey", "NotAllowedError");
    return secret.slice().buffer;
  }
  vi.spyOn(
    unlockMethodsSeams,
    "createPasskeyUnlockCeremony",
  ).mockImplementation(async () => {
    const id = crypto.getRandomValues(new Uint8Array(16));
    const output = crypto.getRandomValues(new Uint8Array(32));
    credentials.set(bytesToB64(id), output);
    return {
      credential: overlapCast({ rawId: id.buffer }),
      prfOutput: output.slice().buffer,
      prfSalt: crypto.getRandomValues(new Uint8Array(32)),
      userId: crypto.getRandomValues(new Uint8Array(16)),
    };
  });
  vi.spyOn(unlockMethodsSeams, "getPasskeyUnlockCeremony").mockImplementation(
    async (record) => answer(record),
  );
  return vi
    .spyOn(unlockMethodsSeams, "getPasskeyUnlockCeremonyFor")
    .mockImplementation(async (records) => {
      const record = records.find((row) =>
        credentials.has(row.credentialIdB64),
      );
      if (!record)
        throw new DOMException("No matching passkey", "NotAllowedError");
      return {
        record,
        credentialIdB64: record.credentialIdB64,
        prfOutput: answer(record),
      };
    });
}

export async function backupKey(text: string) {
  return testVaultKey(readVaultFile(text).header);
}
export async function testVaultKey(header: VaultHeader) {
  const record = header.unlocks?.passkey;
  if (!record) throw new Error("Expected a passkey export");
  return unwrapVaultKeyWithPrf(
    record,
    await unlockMethodsSeams.getPasskeyUnlockCeremony(record),
  );
}

/** Real store publication with a fresh credential on the test authenticator. */
export async function sealTestVault(
  store: Pick<VaultStore, "createWithPasskey">,
) {
  if (!vi.isMockFunction(unlockMethodsSeams.createPasskeyUnlockCeremony))
    installTestPasskeys();
  await store.createWithPasskey();
}

export async function openTestBackup(text: string) {
  const file = readVaultFile(text);
  const key = await testVaultKey(file.header);
  try {
    const { body, bound } = await openVaultBody(file, key);
    return summarizeVaultBody(file, body, bound);
  } finally {
    key.fill(0);
  }
}
