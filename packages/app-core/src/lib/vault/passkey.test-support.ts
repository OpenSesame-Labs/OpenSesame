import { overlapCast } from "@opensesame/os-domain";
import {
  type PasskeyUnlockRecord,
  bytesToB64,
  readVaultFile,
} from "@opensesame/vault-core";
import { vi } from "vitest";
import { unlockMethodsSeams, unwrapVaultKeyWithPrf } from "./unlock-methods.js";

/** Stand in for the authenticator only. The store mints and wraps each vault key. */
export function installTestPasskeys() {
  const credentials = new Map<string, Uint8Array<ArrayBuffer>>();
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
  const record = readVaultFile(text).header.unlocks?.passkey;
  if (!record) throw new Error("Expected a passkey export");
  return unwrapVaultKeyWithPrf(
    record,
    await unlockMethodsSeams.getPasskeyUnlockCeremony(record),
  );
}
