import { installTestPasskeys } from "@opensesame/app-core/lib/vault/passkey.test-support.js";
import { unlockMethodsSeams } from "@opensesame/app-core/lib/vault/unlock-methods.js";
import { vi } from "vitest";
import { openStore } from "./vault-items.js";
import { releaseVaultKv } from "./vault-kv.js";

/** Model only the authenticator, including multiple credentials in the same test. */
export async function seedPasskeyVault(stateDir: string) {
  const store = await openStore({ stateDir });
  try {
    if (!vi.isMockFunction(unlockMethodsSeams.createPasskeyUnlockCeremony))
      installTestPasskeys();
    await store.createWithPasskey();
  } finally {
    store.lock();
    await releaseVaultKv();
  }
}
