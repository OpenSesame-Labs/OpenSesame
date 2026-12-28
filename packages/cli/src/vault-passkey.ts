import { passkeyUnlockRecords } from "@opensesame/app-core/lib/vault/passkey-unlock-session.js";
import {
  getPasskeyUnlockCeremonyFor,
  listPasskeyUnlockRecords,
  unwrapVaultKeyWithPrf,
} from "@opensesame/app-core/lib/vault/unlock-methods.js";
import type { VaultHeader } from "@opensesame/vault-core";

export function vaultPasskeys(header: VaultHeader) {
  // Preserve the existing reader for files that already carry a password wrap.
  if (header.wrap && header.kdf) return [];
  const records = new Map(
    [
      ...listPasskeyUnlockRecords(header.unlocks),
      ...passkeyUnlockRecords(header),
    ].map((row) => [row.credentialIdB64, row]),
  );
  return [...records.values()];
}

/** Existing passkey files require their authenticator. Cancellation never prompts for a password. */
export async function filePasskey(header: VaultHeader) {
  const records = vaultPasskeys(header);
  if (!records.length) return null;
  const { record, prfOutput } = await getPasskeyUnlockCeremonyFor(records);
  try {
    return await unwrapVaultKeyWithPrf(record, prfOutput);
  } finally {
    new Uint8Array(prfOutput).fill(0);
  }
}
