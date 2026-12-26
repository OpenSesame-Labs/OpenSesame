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
import type { VaultStatus } from "./live-join-owner-proof.js";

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
  passkeySealed: boolean,
): Promise<void> {
  if (leftTomb === priorTomb) {
    // Same tomb: destroy only a seal createWithPasskey finished. A create
    // that failed in place never wrapped a key, and destroy() would wipe
    // the vault the person already had.
    if (!passkeySealed) return;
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
    // A failed remove must stay in the message when the return also fails.
    const switched =
      switchFailure instanceof Error
        ? switchFailure.message
        : "Could not switch back to the previous vault";
    const removed =
      removeFailure instanceof Error
        ? removeFailure.message
        : removeFailure !== undefined
          ? "Could not remove the unfinished vault"
          : "";
    const detail = removed.length > 0 ? `${removed}; ${switched}` : switched;
    throw new Error(`${reason}; ${detail}`, {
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

/**
 * `offerRecoveryKey` threw after an owner record existed.
 *
 * Passkey create, passkey cancel, and rollback throw the original error.
 * Callers latch a recovery debt only for this type.
 */
export class LiveJoinRecoveryOfferError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "LiveJoinRecoveryOfferError";
  }
}

/** The door's offer, rethrown so a passkey failure cannot look like one. */
function offerJoinerRecoveryKey(): void {
  try {
    offerRecoveryKey();
  } catch (caught) {
    const message =
      caught instanceof Error && caught.message.length > 0
        ? caught.message
        : "Could not offer the recovery key";
    throw new LiveJoinRecoveryOfferError(message, { cause: caught });
  }
}

/**
 * An abort is not a seal outcome. It rejects the attempt without recording
 * an owner repair or offering the key, so the caller's success path — the
 * only path that clears a recovery debt — never runs for it.
 */
function abortIfSignalled(signal: AbortSignal | undefined): void {
  if (!signal?.aborted) return;
  throw new DOMException("The vault seal was aborted.", "AbortError");
}

/** Seals the joiner's own vault with a passkey before a live ask (ADR 0180). */
export async function sealJoinerVault(input: {
  store: VaultStore;
  vaultStatus: VaultStatus;
  cleanedName: string;
  signal?: AbortSignal;
}): Promise<void> {
  abortIfSignalled(input.signal);
  // The passkey vault is already open. createWithPasskey only seals an empty
  // device, so the repair is the missing owner record. The offer throws
  // LiveJoinRecoveryOfferError: the new owner record is not a finished
  // repair, and the caller must not treat it as one.
  if (input.vaultStatus === "unlocked") {
    await ensureOwnerPerson(input.store.activeTomb(), input.cleanedName);
    abortIfSignalled(input.signal);
    offerJoinerRecoveryKey();
    return;
  }
  const priorTomb = input.store.activeTomb();
  let handshake: PasskeyCreateHandshake | undefined;
  let passkeySealed = false;
  try {
    // credentials.create must run in the tap, before the first await.
    handshake = startPasskeyCreateHandshake(PLATFORM, input.signal);
    if (input.vaultStatus === "locked") {
      await sealNewVault(input.cleanedName, { shareKey: false });
      // The shell is not sealed with an aborted ceremony.
      abortIfSignalled(input.signal);
    }
    await input.store.createWithPasskey(input.signal, PLATFORM, handshake);
    passkeySealed = true;
    // The seal finished but the tab moved on: undo it like a failed seal.
    abortIfSignalled(input.signal);
    await ensureOwnerPerson(input.store.activeTomb(), input.cleanedName);
  } catch (caught) {
    if (handshake) void handshake.credential.catch(() => {});
    // sealNewVault can switch tombs and then throw. createWithPasskey can
    // also seal the tomb it was already on; that id matches priorTomb, and
    // the owner record is still missing.
    const leftTomb = input.store.activeTomb();
    const reason =
      caught instanceof Error ? caught.message : "Vault seal failed";
    // Same tomb and no finished seal returns without destroy(). A finished
    // in-place seal is destroyed. A switched tomb is removed and restored.
    await rollbackPartialSeal(
      input.store,
      leftTomb,
      priorTomb,
      reason,
      passkeySealed,
    );
    throw caught;
  }
  // An abort that lands during the owner write is not a rollback either:
  // the owner record exists, and removing the vault would lose it. The
  // offer simply did not run, so the attempt is not a finished repair.
  abortIfSignalled(input.signal);
  // Same offer the door's makeVault makes once the owner record exists.
  // Outside the rollback: a throw here must not delete a sealed vault.
  // The distinct error is the only rejection that is a recovery debt.
  offerJoinerRecoveryKey();
}
