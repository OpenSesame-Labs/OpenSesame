/**
 * Vault chrome for optional `ai.password-reset` (ADR 0130). Core rotation UI
 * calls through this record so ItemDetail never imports readiness or run
 * trackers. The Pages module installs real hooks when the capability activates.
 */

export type VaultResetRunPhase =
  "queued" | "in-progress" | "needs-you" | "done" | "failed";

export type PasswordResetReadinessSnapshot =
  | { ok: true }
  | { ok: false; reason: "feature-off" | "runtime" | "model" | "approval" };

export type PasswordResetVaultUiSeams = {
  subscribeRuns: (listener: () => void) => () => void;
  runPhaseFor: (scope: string, itemId: string) => VaultResetRunPhase | null;
  evaluateReadiness: (
    approved: readonly string[] | undefined,
  ) => Promise<PasswordResetReadinessSnapshot>;
};

const noop = () => {};

export const passwordResetVaultUiSeams: PasswordResetVaultUiSeams = {
  subscribeRuns: () => noop,
  runPhaseFor: () => null,
  evaluateReadiness: async () => ({ ok: false, reason: "feature-off" }),
};

let version = 0;
const listeners = new Set<() => void>();

function changed(): void {
  version += 1;
  for (const listener of listeners) listener();
}

/**
 * Called when the module installs or removes its hooks, so chrome that read
 * the default seam while the module was still activating reads again.
 */
export function subscribePasswordResetVaultUi(
  listener: () => void,
): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Moves on every install or restore of the seam. */
export function passwordResetVaultUiVersion(): number {
  return version;
}

export function installPasswordResetVaultUi(
  implementation: PasswordResetVaultUiSeams,
): () => void {
  const previous = { ...passwordResetVaultUiSeams };
  Object.assign(passwordResetVaultUiSeams, implementation);
  changed();
  return () => {
    Object.assign(passwordResetVaultUiSeams, previous);
    changed();
  };
}
