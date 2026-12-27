import {
  type PasswordResetReadinessSnapshot,
  passwordResetVaultUiSeams,
  passwordResetVaultUiVersion,
  subscribePasswordResetVaultUi,
} from "@opensesame/app-core/lib/password-reset/vault-ui-seam.js";
import {
  accountWebLoginOrigin,
  enqueueManualRotation,
} from "@opensesame/app-core/lib/vault/rotation-queue.js";
import {
  type VaultItem,
  itemRotationMode,
  itemTypeId,
} from "@opensesame/vault-core";
import { useEffect, useState, useSyncExternalStore } from "react";
import { useComposition } from "../../bindings/capabilities.js";
import { promptConfigurePasswordReset } from "./rotation-password-reset-prompt.js";

export type PasswordResetGenerateResult =
  "queued" | "prompted" | "ineligible" | "no-scope";

/** Same eligibility as the rotation panel: automatic rotation with an https site. */
export function isPasswordResetEligible(item: VaultItem): boolean {
  return (
    itemRotationMode(itemTypeId(item)) === "automatic" &&
    accountWebLoginOrigin(item) !== null
  );
}

/**
 * Whether Password reset can change a website password now: approval alone is
 * not enough, the relay also needs a runtime and a model. `null` while an
 * approved capability's readiness is still being read.
 */
function usePasswordResetReadiness(
  approved: readonly string[] | undefined,
): PasswordResetReadinessSnapshot | null {
  const on = approved?.includes("ai.password-reset") === true;
  // The module installs the real seam as it activates, after approval; read
  // again when it does, or the default seam's `feature-off` would stick.
  const seam = useSyncExternalStore(
    subscribePasswordResetVaultUi,
    passwordResetVaultUiVersion,
    passwordResetVaultUiVersion,
  );
  // A string key: the plan's array may be a new object on every snapshot.
  const key = on ? `${seam}\n${(approved ?? []).join("\n")}` : "";
  const [ready, setReady] = useState<PasswordResetReadinessSnapshot | null>(
    null,
  );
  useEffect(() => {
    if (import.meta.env.OPENSESAME_OPTIONAL_FEATURES === false || !key) return;
    let live = true;
    setReady(null);
    void passwordResetVaultUiSeams
      .evaluateReadiness(key.split("\n").slice(1))
      .then((value) => {
        if (live) setReady(value);
      })
      .catch(() => {
        if (live) setReady(null);
      });
    return () => {
      live = false;
    };
  }, [key]);
  return on ? ready : { ok: false, reason: "feature-off" };
}

/**
 * Request a provider-side reset from the rotation panel. Not configured
 * (capability off or readiness not ok)
 * prompts through the bell tray; configured queues a manual rotation for the
 * caller to offer to the relay. Never touches a secret.
 */
export function usePasswordResetGenerate(item: VaultItem, scope: string) {
  const { plan } = useComposition();
  const eligible = isPasswordResetEligible(item);

  const generate = async (): Promise<PasswordResetGenerateResult> => {
    if (!eligible) return "ineligible";
    const approved = plan?.approvedCapabilities;
    if (
      import.meta.env.OPENSESAME_OPTIONAL_FEATURES === false ||
      approved?.includes("ai.password-reset") !== true
    ) {
      promptConfigurePasswordReset({ ok: false, reason: "feature-off" }, plan);
      return "prompted";
    }
    const readiness =
      await passwordResetVaultUiSeams.evaluateReadiness(approved);
    promptConfigurePasswordReset(readiness, plan);
    if (!readiness.ok) return "prompted";
    if (!scope) return "no-scope";
    if (!enqueueManualRotation(item, scope)) return "ineligible";
    return "queued";
  };

  const readiness = usePasswordResetReadiness(
    eligible && scope && item.deletedAt === null
      ? plan?.approvedCapabilities
      : undefined,
  );
  return { eligible, readiness, generate };
}
