/** Seal the open test vault the way a new vault is sealed: by a passkey. */
import { installTestPasskeys } from "@opensesame/app-core/lib/vault/passkey.test-support.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";

/** The PIN is the vault's optional second way in, never what opens a backup. */
export async function sealWithPasskey(pin?: string) {
  const get = installTestPasskeys();
  await vaultStore.enrollPasskey();
  if (pin) await vaultStore.enrollPin(pin);
  if (vaultStore.getSnapshot().header?.wrap) await vaultStore.removePassword();
  return get;
}
