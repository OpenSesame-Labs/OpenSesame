import {
  type VaultResetRunPhase,
  passwordResetVaultUiSeams,
} from "@opensesame/app-core/lib/password-reset/vault-ui-seam.js";
import {
  accountWebLoginOrigin,
  enqueueManualRotation,
  ensureRotationSchedule,
  rotationEventFor,
  rotationScheduleFor,
  setRotationEnabled,
  subscribeRotationQueue,
} from "@opensesame/app-core/lib/vault/rotation-queue.js";
import { processRotationQueue } from "@opensesame/app-core/lib/vault/rotation-relay.js";
import {
  type VaultItem,
  itemRotationMode,
  itemRotationWarning,
  itemTypeId,
} from "@opensesame/vault-core";
import { useEffect, useState } from "react";
import { usePasswordResetGenerate } from "./use-password-reset-generate.js";

function resetRunHint(phase: VaultResetRunPhase | null): string | null {
  switch (phase) {
    case "queued":
      return "Password reset queued.";
    case "in-progress":
      return "Password reset in progress.";
    case "needs-you":
      return "Password reset needs you on the provider site.";
    case "failed":
      return "Password reset could not finish.";
    default:
      return null;
  }
}

export function useRotationPanel(item: VaultItem, scope: string) {
  const typeId = itemTypeId(item);
  const mode = itemRotationMode(typeId);
  const origin = mode === "automatic" ? accountWebLoginOrigin(item) : null;
  const warning =
    mode === "automatic" && !origin
      ? "Add an HTTPS website to enable automatic rotation."
      : itemRotationWarning(typeId);
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { eligible, passwordResetOn, generate } = usePasswordResetGenerate(
    item,
    scope,
  );

  useEffect(
    () => subscribeRotationQueue(() => setRevision((value) => value + 1)),
    [],
  );
  useEffect(
    () =>
      passwordResetVaultUiSeams.subscribeRuns(() =>
        setRevision((value) => value + 1),
      ),
    [],
  );

  useEffect(() => {
    if (mode === "automatic" && origin && scope)
      ensureRotationSchedule(item, scope);
  }, [item, mode, origin, scope]);

  void revision;

  const schedule =
    mode === "automatic" ? rotationScheduleFor(scope, item.id) : null;
  const event = rotationEventFor(scope, item.id);
  const runPhase = passwordResetVaultUiSeams.runPhaseFor(scope, item.id);
  const runHint = resetRunHint(runPhase);

  const toggle = () => {
    if (!schedule) return;
    setError(null);
    setRotationEnabled(scope, item.id, !schedule.enabled);
  };

  const rotate = async () => {
    setBusy(true);
    setError(null);
    let queued = false;
    try {
      if (!eligible) {
        // No provider path: keep the plain queue entry the panel has always
        // made, which stays visibly out of sync without a relay.
        if (!scope) throw new Error("The vault is not open.");
        if (!enqueueManualRotation(item, scope))
          throw new Error("This item type has no generator.");
        queued = true;
      } else {
        const result = await generate();
        if (result === "no-scope") throw new Error("The vault is not open.");
        if (result === "ineligible")
          throw new Error("This item type has no generator.");
        if (result === "prompted") return;
        queued = true;
      }
      await processRotationQueue(scope);
    } catch {
      const pending = rotationEventFor(scope, item.id);
      setError(
        queued
          ? pending
            ? "Rotation is queued and may retry. Its status could not be confirmed."
            : "Could not confirm the rotation status. Check before trying again."
          : pending
            ? "Could not start this request. An earlier rotation is still pending."
            : "Could not start rotation. Try again.",
      );
    } finally {
      setBusy(false);
    }
  };

  return {
    mode,
    eligible,
    passwordResetOn,
    warning,
    schedule,
    event,
    runHint,
    busy,
    error,
    toggle,
    rotate,
  };
}
