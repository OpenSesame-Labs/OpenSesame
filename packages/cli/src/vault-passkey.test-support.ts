/**
 * Stand-in for the WebAuthn PRF ceremony. Wrapping and unwrapping stay real.
 * Each created credential keeps its own PRF output, so two vaults in one
 * process unlock with the passkey that sealed them.
 */
import {
  type PasskeyCeremony,
  type PasskeyUnlockCeremonyResult,
  type PasskeyUnlockRecord,
  unlockMethodsSeams,
} from "@opensesame/app-core/lib/vault/unlock-methods.js";
import { overlapCast } from "@opensesame/os-domain";
import { bytesToB64, randomBytes } from "@opensesame/vault-core";

const MISS =
  "This authenticator did not return a WebAuthn PRF result for unlock.";

/** Install the ceremony. The returned function puts the real one back. */
export function installCliPasskeyCeremony(): () => void {
  const original = {
    createPasskeyUnlockCeremony: unlockMethodsSeams.createPasskeyUnlockCeremony,
    getPasskeyUnlockCeremony: unlockMethodsSeams.getPasskeyUnlockCeremony,
    getPasskeyUnlockCeremonyFor: unlockMethodsSeams.getPasskeyUnlockCeremonyFor,
  };
  const prfByCredential = new Map<string, ArrayBuffer>();

  function prfFor(record: PasskeyUnlockRecord): ArrayBuffer {
    const prf = prfByCredential.get(record.credentialIdB64);
    if (!prf) throw new Error(MISS);
    return prf;
  }

  unlockMethodsSeams.createPasskeyUnlockCeremony =
    async (): Promise<PasskeyCeremony> => {
      const rawId = randomBytes(16);
      const prfOutput: ArrayBuffer = overlapCast(randomBytes(32).buffer);
      prfByCredential.set(bytesToB64(rawId), prfOutput);
      return {
        credential: overlapCast({ rawId: rawId.buffer }),
        prfOutput,
        prfSalt: randomBytes(32),
        userId: randomBytes(16),
      };
    };
  unlockMethodsSeams.getPasskeyUnlockCeremony = async (record) =>
    prfFor(record);
  unlockMethodsSeams.getPasskeyUnlockCeremonyFor = async (
    records,
  ): Promise<PasskeyUnlockCeremonyResult> => {
    const record = records[0];
    if (!record) throw new Error(MISS);
    return {
      prfOutput: prfFor(record),
      record,
      credentialIdB64: record.credentialIdB64,
    };
  };

  return () => {
    Object.assign(unlockMethodsSeams, original);
    prfByCredential.clear();
  };
}
