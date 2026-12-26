/**
 * The local half of secret-reference resolution: an `os://vault/item/field`
 * reference is read from this device's OpenSesame vault. The vault must
 * already be open with a passkey. A password does not open it. Resolution
 * is read-only and the open store is shared for the life of the process.
 */
import { configureHost } from "@opensesame/app-core/host.js";
import { PasswordSealRefused } from "@opensesame/app-core/lib/vault/password-seal-refusal.js";
import type { VaultStore } from "@opensesame/app-core/lib/vault/store.js";
import {
  createNodeHost,
  defaultStateDir,
} from "@opensesame/app-core/node/host.js";
import { useVaultKv } from "./vault-kv.js";

let unlockedStore: Promise<VaultStore> | undefined;

async function openUnlockedStore(): Promise<VaultStore> {
  const stateDir = defaultStateDir();
  await useVaultKv(stateDir);
  configureHost(createNodeHost({ stateDir }));
  const { vaultStore } = await import(
    "@opensesame/app-core/lib/vault/store.js"
  );
  // rehydrate leaves an in-memory passkey session alone. lock() would drop
  // that session, and a password must not be asked to open what it dropped.
  vaultStore.rehydrate();
  const snapshot = vaultStore.getSnapshot();
  if (snapshot.status === "unlocked" && !snapshot.awaitingSecondStep) {
    return vaultStore;
  }
  throw new PasswordSealRefused();
}

/** Resolve one os:// reference against the unlocked local vault. */
export async function readLocalReference(reference: string): Promise<string> {
  unlockedStore ??= openUnlockedStore();
  try {
    await unlockedStore;
  } catch (error) {
    unlockedStore = undefined;
    throw error;
  }
  const { resolveLocalReference } = await import(
    "@opensesame/app-core/lib/vault/password-workflows.js"
  );
  return resolveLocalReference(reference);
}
