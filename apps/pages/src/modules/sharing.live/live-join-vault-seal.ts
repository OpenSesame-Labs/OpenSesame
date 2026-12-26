import { ensureOwnerPerson } from "@opensesame/app-core/lib/local-directory-bootstrap.js";
import { startPasskeyCreateHandshake } from "@opensesame/app-core/lib/vault/unlock-methods.js";
import { sealNewVault } from "@opensesame/app-core/lib/vaults.js";
import type { VaultStore } from "@opensesame/app-core/lib/vault/store.js";
import type { VaultStatus } from "./live-join-ask-state.js";

/** Seals the joiner's own vault with a passkey before a live ask (ADR 0180). */
export async function sealJoinerVault(input: {
  store: VaultStore;
  vaultStatus: VaultStatus;
  cleanedName: string;
  signal?: AbortSignal;
}): Promise<void> {
  if (input.vaultStatus === "locked") {
    await sealNewVault(input.cleanedName, { shareKey: false });
  }
  const handshake = startPasskeyCreateHandshake({}, input.signal);
  await input.store.createWithPasskey(input.signal, undefined, handshake);
  await ensureOwnerPerson(input.store.activeTomb(), input.cleanedName);
}