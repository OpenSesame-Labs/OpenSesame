import {
  recoveryKeyOffered,
  subscribeRecoveryOffer,
} from "@opensesame/app-core/lib/vault/pending-import.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import { sessionStore } from "@opensesame/app-core/ports.js";
import { joinDraft } from "./live-hooks.js";

/**
 * An unlocked tomb with no owner is not ready to join. The latch that
 * remembers a failed seal is in memory only, so a reload has to read this
 * again.
 */
export const MISSING_OWNER =
  "This vault has no owner. Create it with a passkey before joining.";

/**
 * The recovery sheet is still owed for this tomb. An owner in the directory
 * is not that offer. A missing-owner sentence, or no words at all, is not
 * either. The join-draft matrix uses the same split: an owner lifts a
 * missing-owner hold, and a blank failure is not a debt.
 *
 * The draft holds one sentence for the tab. `recoveryTomb` is the vault
 * that sentence was stored for. A later `activeTomb` does not inherit it.
 * An empty `recoveryTomb` has not been bound yet; the tomb asking binds it.
 */
export function recoveryOwed(tomb: string): boolean {
  if (
    tomb.length === 0 ||
    !joinDraft.sealBlocked ||
    joinDraft.failed.length === 0 ||
    joinDraft.failed === MISSING_OWNER
  ) {
    return false;
  }
  if (joinDraft.recoveryTomb.length === 0) return true;
  return joinDraft.recoveryTomb === tomb;
}

/** This draft sentence belongs to a different tomb than the one asking. */
export function foreignRecoveryLatch(tomb: string): boolean {
  return joinDraft.recoveryTomb.length > 0 && joinDraft.recoveryTomb !== tomb;
}

/**
 * No owner, or a directory read that threw. The only latch this holds is
 * the missing-owner one. An arbitrary `joinDraft.failed` sentence is not a
 * recovery debt and must not be bound to this tomb: a binding is what
 * `recoveryDebtText` later persists as `recoveryOwed`, turning a passkey
 * cancel or a thrown seal into a recovery sheet for a vault with no owner.
 * This tomb's own recovery words, already bound by a real offer failure,
 * stay.
 */
export function holdMissingOwner(
  tomb: string,
  note: (words: string) => void,
  block: (next: boolean) => void,
): void {
  block(true);
  if (foreignRecoveryLatch(tomb)) {
    note(MISSING_OWNER);
    return;
  }
  if (joinDraft.failed.length === 0) note(MISSING_OWNER);
}

/**
 * Tab-scoped copy of a failed recovery offer for one tomb.
 *
 * `joinDraft` dies on reload. The directory can already name an owner, and
 * `recoveryOwed(tomb)` would then be false, so Join would skip the sheet. The
 * words are the same sentence already on the form, not a key and not a seal.
 * The tomb id is in the key so a different vault does not inherit the debt.
 */
export function liveJoinRecoveryDebtKey(tomb: string): string {
  return `opensesame.live-join.recovery-owed.${tomb}`;
}

function readRecoveryOwed(tomb: string): string | null {
  if (tomb.length === 0) return null;
  try {
    const words = sessionStore().getItem(liveJoinRecoveryDebtKey(tomb));
    if (words === null || words.length === 0 || words === MISSING_OWNER) {
      return null;
    }
    return words;
  } catch {
    return null;
  }
}

export function rememberRecoveryOwed(tomb: string, words: string): void {
  if (tomb.length === 0 || words.length === 0 || words === MISSING_OWNER) {
    return;
  }
  try {
    // Same words the form already shows. A reload has to keep the debt or
    // an owner in the directory opens Join with the sheet skipped.
    // ast-grep-ignore: ts-localstorage-set
    sessionStore().setItem(liveJoinRecoveryDebtKey(tomb), words);
  } catch {
    /* private mode — the in-memory latch is the only hold then */
  }
}

export function forgetRecoveryOwed(tomb: string): void {
  if (tomb.length === 0) return;
  try {
    sessionStore().removeItem(liveJoinRecoveryDebtKey(tomb));
  } catch {
    /* nothing was stored */
  }
}

/**
 * Words still owed for this tomb. Session storage wins. A memory-only latch
 * counts only when it was already bound to this tomb (private mode has no
 * storage). An unbound sentence is not copied onto whatever tomb is active.
 */
export function recoveryDebtText(tomb: string): string | null {
  if (tomb.length === 0) return null;
  const stored = readRecoveryOwed(tomb);
  if (stored) return stored;
  if (joinDraft.recoveryTomb === tomb && recoveryOwed(tomb)) {
    return joinDraft.failed;
  }
  return null;
}

/**
 * Copy a stored offer failure onto the latch. An owner read calls this.
 * A foreign tomb's sentence can still be sitting on the draft. That is not
 * this tomb's debt, even when the words match, so it must not skip the copy.
 */
export function adoptStoredRecoveryDebt(
  tomb: string,
  note: (words: string) => void,
  block: (next: boolean) => void,
): void {
  const stored = readRecoveryOwed(tomb);
  if (!stored) return;
  if (
    joinDraft.recoveryTomb === tomb &&
    joinDraft.sealBlocked &&
    joinDraft.failed === stored
  ) {
    return;
  }
  // Unscoped words that already match this tomb: bind them, don't rewrite.
  if (
    joinDraft.recoveryTomb.length === 0 &&
    joinDraft.sealBlocked &&
    joinDraft.failed === stored
  ) {
    joinDraft.recoveryTomb = tomb;
    return;
  }
  joinDraft.recoveryTomb = tomb;
  block(true);
  note(stored);
}

const recoveryDebtWatchers = new Set<() => void>();

export function watchRecoveryDebtReleased(listener: () => void): () => void {
  recoveryDebtWatchers.add(listener);
  return () => {
    recoveryDebtWatchers.delete(listener);
  };
}

/**
 * The recovery sheet finished (`settleRecoveryOffer`). The offer ran, so
 * this tomb no longer owes it. A lock withdraws the sheet without settling
 * it; that path is not this one (`vaultStore` is already locked).
 */
function releaseRecoveryDebt(tomb: string): void {
  forgetRecoveryOwed(tomb);
  // Settling one vault must not wipe another vault's sentence off the draft.
  if (!recoveryOwed(tomb)) return;
  joinDraft.recoveryTomb = "";
  joinDraft.sealBlocked = false;
  joinDraft.failed = "";
  for (const watcher of recoveryDebtWatchers) watcher();
}

subscribeRecoveryOffer(() => {
  if (recoveryKeyOffered()) return;
  if (!vaultStore.isUnlocked()) return;
  releaseRecoveryDebt(vaultStore.activeTomb());
});

/**
 * A seal or offer failure the owner effect will keep. Empty words and the
 * missing-owner sentence are not that debt, so they must not be what an
 * aborted offer leaves behind once an owner record exists.
 */
export function sealFailureWords(error: unknown): string {
  const fallback = "This browser could not seal a vault with a passkey";
  const words =
    error instanceof Error && error.message.length > 0
      ? error.message
      : fallback;
  return words === MISSING_OWNER ? fallback : words;
}
