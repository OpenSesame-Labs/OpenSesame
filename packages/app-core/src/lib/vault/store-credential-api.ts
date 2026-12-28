/** PIN enrollment remains available after sealing. ADR 0235 forbids typed seals. */
import type { VaultHeader } from "@opensesame/vault-core";
import { withCurrentCredentialRetiredGuard } from "./current-credential-retired-guard.js";
import {
  listPasskeyUnlockRecords,
  wrapVaultKeyWithPin,
} from "./unlock-methods.js";
import { assertNewPin } from "./unlock-secret-guard.js";

type CredentialHost = Readonly<{
  context: () => () => void;
  raw: () => Uint8Array;
  unlockedHeader: () => VaultHeader;
  allowMutation: () => void;
  publishHeader: (header: VaultHeader, check: () => void) => Promise<void>;
}>;

async function rejectTypedSeal(
  _credential: string,
  _next?: string,
  _hint?: string,
): Promise<void> {
  throw new Error("Vault sealing requires a passkey.");
}

export function createStoreCredentialApi(host: CredentialHost) {
  return {
    create: rejectTypedSeal,
    createWithPin: rejectTypedSeal,
    enrollPassword: rejectTypedSeal,
    async changeMasterPassword(current: string, next: string, hint?: string) {
      host.unlockedHeader();
      return rejectTypedSeal(current, next, hint);
    },
    async enrollPin(pin: string) {
      host.allowMutation();
      const header = host.unlockedHeader();
      if (!listPasskeyUnlockRecords(header.unlocks).length)
        throw new Error("Vault sealing requires a passkey.");
      await withCurrentCredentialRetiredGuard(
        pin,
        host.context(),
        async (check) => {
          await assertNewPin(pin);
          const record = await wrapVaultKeyWithPin(host.raw(), pin);
          check();
          await host.publishHeader(
            { ...header, unlocks: { ...header.unlocks, pin: record } },
            check,
          );
        },
      );
    },
  };
}
