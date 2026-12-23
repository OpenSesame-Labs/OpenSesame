import { isBoolean, isNumber, isString } from "@opensesame/os-domain";
import { estimateStrength } from "./password.js";

export type VaultPrefs = {
  /** Minutes of inactivity before the vault locks. 0 disables the timer. */
  autoLockMinutes: number;
  /** Lock as soon as the tab is hidden. */
  lockOnHide: boolean;
  /**
   * When true, vault lock also ends the Identity session.
   * Off by default — idle vault lock should not sign you out of everything.
   */
  signOutOnLock: boolean;
  /** Seconds before attempting to clear a copied secret. 0 disables the timer. */
  clipboardClearSeconds: number;
  theme: "system" | "light" | "dark";
  /**
   * Bumped when defaults change so existing devices pick up a one-time
   * migration (e.g. retiring the old 15-minute auto-lock default).
   */
  prefsRevision?: number;
  /**
   * Set once this vault has been told that Self-issued OpenID or Ambient
   * single sign-on is still approved. System-owned, like `prefsRevision`.
   * Absent means the notice has not been shown. Never turns the features off.
   */
  legacyIdentityNoticeSeen?: boolean | undefined;
  /**
   * The recovery key that was shown and never answered for: the page was left
   * with the sheet open (ADR 0231). It still opens the vault, but nobody has
   * said they hold it. System-owned.
   */
  unansweredRecoveryKey?: string | undefined;
};

/** Current prefs schema revision — bump when shipping a one-time prefs migrate. */
export const VAULT_PREFS_REVISION = 2;

export const defaultPrefs: VaultPrefs = {
  // Off by default: closing the window already drops the key from memory.
  // Operators who want idle lock opt in under Settings → General → Locking.
  autoLockMinutes: 0,
  lockOnHide: false,
  signOutOnLock: false,
  clipboardClearSeconds: 30,
  theme: "system",
  prefsRevision: VAULT_PREFS_REVISION,
};

/** Merge stored prefs with defaults and apply one-time migrations. */
export function normalizeVaultPrefs(
  raw: Partial<VaultPrefs> | null | undefined,
): VaultPrefs {
  const incoming = raw ?? {};
  const merged: VaultPrefs = {
    ...defaultPrefs,
    ...incoming,
    prefsRevision: Math.max(
      Number(incoming.prefsRevision ?? 0) || 0,
      VAULT_PREFS_REVISION,
    ),
  };
  // Revision 2: prior default was 15 min auto-lock — migrate to off.
  const priorRevision = Number(incoming.prefsRevision ?? 0) || 0;
  if (priorRevision < 2 && incoming.autoLockMinutes === 15) {
    merged.autoLockMinutes = 0;
  }
  if (!isBoolean(merged.signOutOnLock)) {
    merged.signOutOnLock = false;
  }
  if (!isBoolean(merged.legacyIdentityNoticeSeen)) {
    merged.legacyIdentityNoticeSeen = undefined;
  }
  if (!isString(merged.unansweredRecoveryKey)) {
    merged.unansweredRecoveryKey = undefined;
  }
  if (
    !isNumber(merged.autoLockMinutes) ||
    !Number.isFinite(merged.autoLockMinutes) ||
    merged.autoLockMinutes < 0
  ) {
    merged.autoLockMinutes = 0;
  }
  return merged;
}

export const MIN_MASTER_PASSWORD_LENGTH = 12;

/** What is wrong with a new vault password and what to do about it, or null. */
export function masterPasswordProblem(password: string): string | null {
  if (password.length < MIN_MASTER_PASSWORD_LENGTH) {
    return `Use at least ${MIN_MASTER_PASSWORD_LENGTH} characters. Three or four words together work well.`;
  }
  if (estimateStrength(password).score < 2) {
    return "That password is too easy to guess. Try three or four words that do not go together.";
  }
  return null;
}

/** Create and re-key share one policy so a change cannot weaken the KDF input. */
export function assertMasterPasswordPolicy(password: string): void {
  const problem = masterPasswordProblem(password);
  if (problem) throw new Error(problem);
}
