import { PasswordSealRefused } from "@opensesame/app-core/lib/vault/password-seal-refusal.js";
import type { VaultStore } from "@opensesame/app-core/lib/vault/store.js";
import { listAvailableUnlockMethods } from "@opensesame/app-core/lib/vault/unlock-methods.js";

/**
 * Open the device vault with a passkey when the CLI has a WebAuthn host.
 * A password or PIN must not create, seal, or open one. A legacy header
 * with no passkey is refused; the screen recreates it with a passkey
 * rather than unsealing the old wrap.
 */
export async function ensureVault(
  store: VaultStore,
  options?: { createIfEmpty?: boolean },
): Promise<void> {
  if (store.getSnapshot().status === "unlocked") return;
  if (store.getSnapshot().status === "empty") {
    if (!options?.createIfEmpty) {
      throw new Error("There is no vault yet. Create an item with vault new.");
    }
    await store.createWithPasskey();
    return;
  }
  const methods = listAvailableUnlockMethods(store.getSnapshot().header);
  if (methods.includes("passkey")) {
    await store.unlockWithPasskey();
    return;
  }
  throw new PasswordSealRefused();
}