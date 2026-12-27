import {
  type PasswordResetReadinessSnapshot,
  passwordResetVaultUiSeams,
  subscribePasswordResetVaultUi,
} from "@opensesame/app-core/lib/password-reset/vault-ui-seam.js";
import type { EffectivePlan } from "@opensesame/capability-composition";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Link } from "react-router";
import { useConnectorRoads } from "../../bindings/connector-roads.js";
import { IconArrowRight } from "../../components/Icons.js";
import { StatusMark } from "../../components/StatusMark.js";
import {
  RESET_APPROVAL_NEEDED,
  resetSetup,
} from "../../lib/setup-suggestions.js";

/** Some installations already have a remote browser. Check the same
 * prerequisites as the vault, only when asked. Never enqueue a reset. */
export function ResetSetupCheck({ plan }: { plan: EffectivePlan }) {
  const roads = useConnectorRoads();
  const [open, setOpen] = useState(false);
  // A person can open the disclosure as soon as the switch commits,
  // before the module has installed its readiness check.
  const evaluate = useSyncExternalStore(
    subscribePasswordResetVaultUi,
    () => passwordResetVaultUiSeams.evaluateReadiness,
  );
  const [result, setResult] = useState<
    PasswordResetReadinessSnapshot | "failed" | null
  >(null);
  useEffect(() => {
    setResult(null);
    if (!open) return;
    let current = true;
    void evaluate(plan.approvedCapabilities)
      .catch(() => "failed" as const)
      .then((answer) => {
        if (current) setResult(answer);
      });
    return () => {
      current = false;
    };
  }, [evaluate, open, plan.approvedCapabilities]);
  const next =
    result && result !== "failed" && !result.ok
      ? resetSetup(plan, result.reason, roads.pages)
      : null;
  return (
    <details
      className="reset-setup"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>Remote browser and AI setup</summary>
      <output className="setup-tip" aria-live="polite">
        {!result ? (
          "Checking setup…"
        ) : result === "failed" ? (
          <StatusMark
            tone="err"
            label="Could not check setup. Reopen to retry."
          />
        ) : result.ok ? (
          "Ready for password resets. Open a saved login in your vault. Under Rotation, use the circular arrow to request a password change."
        ) : result.reason === "approval" ? (
          RESET_APPROVAL_NEEDED
        ) : result.reason === "feature-off" ? (
          "Password reset isn’t ready yet. Reopen to retry."
        ) : next ? (
          <Link to={next.to} state={{ fromSetup: true }}>
            {next.label}
            <IconArrowRight size={14} />
          </Link>
        ) : (
          "Automatic reset is unavailable here. Change the password on the website, then update the saved password."
        )}
      </output>
    </details>
  );
}
