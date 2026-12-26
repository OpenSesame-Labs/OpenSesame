import { ensureOwnerPerson } from "@opensesame/app-core/lib/local-directory-bootstrap.js";
import { offerRecoveryKey } from "@opensesame/app-core/lib/vault/pending-import.js";
import type { VaultStore } from "@opensesame/app-core/lib/vault/store.js";
import {
  type PasskeyCreateHandshake,
  startPasskeyCreateHandshake,
} from "@opensesame/app-core/lib/vault/unlock-methods.js";
import {
  removeVault,
  sealNewVault,
  switchVault,
} from "@opensesame/app-core/lib/vaults.js";
import type { VaultStatus } from "./live-join-ask-state.js";

/** This device only. A security key is not attached on the join seal. */
const PLATFORM = { attachment: "platform" as const };

/**
 * Undo a seal that never recorded an owner.
 *
 * A switched shell is removed and the prior tomb restored. An in-place seal
 * keeps the same tomb id. Locking it leaves the passkey wrap, so the same
 * vault opens again with no owner, and removeVault cannot delete the
 * personal project. destroy() wipes that seal and leaves the device empty,
 * which is the seal-required state createWithPasskey started from.
 */
async function rollbackPartialSeal(
  store: VaultStore,
  leftTomb: string,
  priorTomb: string,
  reason: string,
): Promise<void> {
  if (leftTomb === priorTomb) {
    try {
      await store.destroy();
    } catch (undoFailure) {
      const undone =
        undoFailure instanceof Error
          ? undoFailure.message
          : "Could not remove the unfinished vault";
      throw new Error(`${reason}; ${undone}`, { cause: undoFailure });
    }
    return;
  }
  let removeFailure: unknown;
  try {
    await removeVault(leftTomb);
  } catch (error) {
    // The shell may already be gone. Still try to restore the prior vault.
    removeFailure = error;
  }
  try {
    await switchVault(priorTomb);
  } catch (switchFailure) {
    // A failed remove must not hide a failed return to the prior tomb.
    const switched =
      switchFailure instanceof Error
        ? switchFailure.message
        : "Could not switch back to the previous vault";
    throw new Error(`${reason}; ${switched}`, {
      cause: switchFailure,
    });
  }
  if (removeFailure !== undefined) {
    const removed =
      removeFailure instanceof Error
        ? removeFailure.message
        : "Could not remove the unfinished vault";
    throw new Error(`${reason}; ${removed}`, { cause: removeFailure });
  }
}

/** Seals the joiner's own vault with a passkey before a live ask (ADR 0180). */
export async function sealJoinerVault(input: {
  store: VaultStore;
  vaultStatus: VaultStatus;
  cleanedName: string;
  signal?: AbortSignal;
}): Promise<void> {
  // The passkey vault is already open. createWithPasskey only seals an empty
  // device, so the repair is the missing owner record.
  if (input.vaultStatus === "unlocked") {
    await ensureOwnerPerson(input.store.activeTomb(), input.cleanedName);
    offerRecoveryKey();
    return;
  }
  const priorTomb = input.store.activeTomb();
  let handshake: PasskeyCreateHandshake | undefined;
  let passkeySealed = false;
  // credentials.create is started before the first await, so the sheet is
  // already up while sealNewVault runs. The caller's signal means the person
  // left; aborting it here would hide a seal error. This signal dismisses
  // the sheet, and a caller abort still reaches it.
  const sheet = new AbortController();
  const onParentAbort = () => {
    sheet.abort(input.signal?.reason);
  };
  if (input.signal) {
    if (input.signal.aborted) sheet.abort(input.signal.reason);
    else input.signal.addEventListener("abort", onParentAbort, { once: true });
  }
  try {
    // credentials.create must run in the tap, before the first await.
    handshake = startPasskeyCreateHandshake(PLATFORM, sheet.signal);
    if (input.vaultStatus === "locked") {
      await sealNewVault(input.cleanedName, { shareKey: false });
    }
    await input.store.createWithPasskey(sheet.signal, PLATFORM, handshake);
    passkeySealed = true;
    await ensureOwnerPerson(input.store.activeTomb(), input.cleanedName);
  } catch (caught) {
    // Sinking the promise does not close the platform sheet. Abort the
    // signal that credentials.create is listening on.
    if (handshake) void handshake.credential.catch(() => {});
    if (!passkeySealed) sheet.abort();
    // sealNewVault can switch tombs and then throw. createWithPasskey can
    // also seal the tomb it was already on; that id matches priorTomb, and
    // the owner record is still missing.
    const leftTomb = input.store.activeTomb();
    if (leftTomb !== priorTomb || passkeySealed) {
      const reason =
        caught instanceof Error ? caught.message : "Vault seal failed";
      await rollbackPartialSeal(input.store, leftTomb, priorTomb, reason);
    }
    throw caught;
  } finally {
    input.signal?.removeEventListener("abort", onParentAbort);
  }
  // Same offer the door's makeVault makes once the owner record exists.
  // Outside the rollback: a throw here must not delete a sealed vault.
  offerRecoveryKey();
}
