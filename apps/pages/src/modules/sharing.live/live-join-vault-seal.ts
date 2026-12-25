import { ensureOwnerPerson } from "@opensesame/app-core/lib/local-directory-bootstrap.js";
import { offerRecoveryKey } from "@opensesame/app-core/lib/vault/pending-import.js";
import {
  startPasskeyCreateHandshake,
  type PasskeyCreateHandshake,
} from "@opensesame/app-core/lib/vault/unlock-methods.js";
import {
  removeVault,
  sealNewVault,
  switchVault,
} from "@opensesame/app-core/lib/vaults.js";
import type { VaultStore } from "@opensesame/app-core/lib/vault/store.js";
import type { VaultStatus } from "./live-join-ask-state.js";

/** This device only. A security key is not attached on the join seal. */
const PLATFORM = { attachment: "platform" as const };

/** Seals the joiner's own vault with a passkey before a live ask (ADR 0180). */
export async function sealJoinerVault(input: {
  store: VaultStore;
  vaultStatus: VaultStatus;
  cleanedName: string;
  signal?: AbortSignal;
}): Promise<void> {
  const priorTomb = input.store.activeTomb();
  let handshake: PasskeyCreateHandshake | undefined;
  try {
    // credentials.create must run in the tap, before the first await.
    handshake = startPasskeyCreateHandshake(PLATFORM, input.signal);
    if (input.vaultStatus === "locked") {
      await sealNewVault(input.cleanedName, { shareKey: false });
    }
    await input.store.createWithPasskey(
      input.signal,
      PLATFORM,
      handshake,
    );
    await ensureOwnerPerson(input.store.activeTomb(), input.cleanedName);
  } catch (caught) {
    if (handshake) void handshake.credential.catch(() => {});
    // sealNewVault can switch tombs and then throw, and createWithPasskey
    // can leave a shell other than the one recorded after a successful seal.
    const leftTomb = input.store.activeTomb();
    if (leftTomb !== priorTomb) {
      try {
        await removeVault(leftTomb);
      } catch {
        // The shell may already be gone. Still try to restore the prior vault.
      }
      try {
        await switchVault(priorTomb);
      } catch (switchFailure) {
        // A failed remove must not hide a failed return to the prior tomb.
        const original =
          caught instanceof Error ? caught.message : "Vault seal failed";
        const switched =
          switchFailure instanceof Error
            ? switchFailure.message
            : "Could not switch back to the previous vault";
        throw new Error(`${original}; ${switched}`, {
          cause: switchFailure,
        });
      }
    }
    throw caught;
  }
  // Same offer the door's makeVault makes once the owner record exists.
  // Outside the rollback: a throw here must not delete a sealed vault.
  offerRecoveryKey();
}