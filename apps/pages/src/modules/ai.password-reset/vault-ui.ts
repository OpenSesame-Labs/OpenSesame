import { browserInference } from "@opensesame/app-core/lib/browser-inference.js";
import { currentBrowserGrant } from "@opensesame/app-core/lib/browser-pairing.js";
import { hostBase } from "@opensesame/app-core/lib/identity.js";
import {
  loadModelProvider,
  resolveModelPlane,
} from "@opensesame/app-core/lib/model-provider.js";
import {
  evaluatePasswordResetReadiness,
  passwordResetFeatureApproved,
} from "@opensesame/app-core/lib/password-reset/readiness.js";
import {
  subscribeVaultResetRuns,
  vaultResetRunFor,
} from "@opensesame/app-core/lib/password-reset/vault-run-tracker.js";
import {
  type PasswordResetVaultUiSeams,
  installPasswordResetVaultUi,
} from "@opensesame/app-core/lib/password-reset/vault-ui-seam.js";

export function installPasswordResetVaultUiSeams(
  vault: Readonly<{ tomb: string | null }>,
): () => void {
  const implementation: PasswordResetVaultUiSeams = {
    subscribeRuns: subscribeVaultResetRuns,
    runPhaseFor: (scope, itemId) =>
      vaultResetRunFor(scope, itemId)?.phase ?? null,
    evaluateReadiness: async (approved) => {
      if (!passwordResetFeatureApproved(approved))
        return { ok: false, reason: "feature-off" };
      // Without permission to submit a change, setting up a remote
      // browser or downloading a model would leave the person stuck.
      // Only inspect this tab's existing grant. Never initiate pairing.
      const grant = currentBrowserGrant(hostBase());
      if (!grant?.capabilities.includes("host.rotations.write"))
        return { ok: false, reason: "approval" };
      const verdict = await browserInference();
      const plane = resolveModelPlane(loadModelProvider(), verdict);
      return evaluatePasswordResetReadiness(approved, plane, vault.tomb);
    },
  };
  return installPasswordResetVaultUi(implementation);
}
