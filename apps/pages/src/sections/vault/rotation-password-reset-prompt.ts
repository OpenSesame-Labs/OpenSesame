import { connectorPagesOpen } from "@opensesame/app-core/lib/connect-roads.js";
import {
  hideToast,
  showToast,
  toastOf,
} from "@opensesame/app-core/lib/notice-toast.js";
import {
  type StatusNoticeInput,
  dismissNotice,
  setStatusNotice,
} from "@opensesame/app-core/lib/notices.js";
import type { PasswordResetReadinessSnapshot } from "@opensesame/app-core/lib/password-reset/vault-ui-seam.js";
import type { EffectivePlan } from "@opensesame/capability-composition";
import type { itemRotationMode } from "@opensesame/vault-core";
import {
  RESET_APPROVAL_NEEDED,
  resetSetup,
} from "../../lib/setup-suggestions.js";

const ID = "vault:password-reset-setup";

/** Feedback for an explicit reset request, even when optional tips are off.
 * One tray entry, reachable directly from the page, never a desktop alert. */
export function promptConfigurePasswordReset(
  readiness: PasswordResetReadinessSnapshot,
  plan: EffectivePlan | null,
): void {
  if (readiness.ok) {
    dismissNotice(ID);
    hideToast(ID);
    return;
  }
  const { text, step } = rotationGap(
    readiness.reason,
    plan,
    connectorPagesOpen(),
  );
  const input: StatusNoticeInput = {
    id: ID,
    tone: "info",
    title: "Password reset",
    body: step?.body ?? text,
  };
  if (step) input.open = { label: "Settings", to: step.to };
  showToast(toastOf(setStatusNotice(input)));
}

type ItemRotationMode = ReturnType<typeof itemRotationMode>;

/** Why Password reset cannot change a website password yet. */
export type PasswordResetGap = Extract<
  PasswordResetReadinessSnapshot,
  { ok: false }
>["reason"];

/** What rotation is, said once at the top of the panel in every mode. */
export function rotationSummary(mode: ItemRotationMode): string | null {
  if (mode === "automatic")
    return "Rotation swaps this password for a new one on the website, so an old copy that leaked stops working.";
  if (mode === "manual")
    return "Rotation replaces this secret with a new one, so an old copy that leaked stops working.";
  return null;
}

/** Password reset is ready: a due rotation is changed at the website. */
export const ROTATION_READY =
  "When a rotation comes due, Password reset changes it on the website for you.";

/** The panel and its notice agree on the next usable step. */
export function rotationGap(
  reason: PasswordResetGap,
  plan: EffectivePlan | null,
  routed: boolean,
) {
  const step = plan && resetSetup(plan, reason, routed);
  // A core-only build has no Password reset, so there is never a next step.
  if (import.meta.env.OPENSESAME_OPTIONAL_FEATURES === false || !step) {
    const starting =
      reason === "feature-off" &&
      plan?.capabilities["ai.password-reset"]?.approved;
    const text =
      reason === "approval"
        ? RESET_APPROVAL_NEEDED
        : starting
          ? "Password reset isn’t ready yet. Try again in a moment."
          : "Automatic reset is unavailable here. Change the password on the website, then update the saved password.";
    return { text, step: null };
  }
  const text =
    reason === "feature-off"
      ? "Password reset is off. Scheduled changes wait until you set it up."
      : reason === "runtime"
        ? "Password reset still needs a remote browser to visit the website."
        : "Password reset still needs an AI model to guide the remote browser.";
  // The panel's adjacent sentence explains the goal. Keep the link
  // short enough for its single-line control on phones.
  const label =
    reason === "feature-off"
      ? "Turn on password reset"
      : reason === "runtime"
        ? "Set up a remote browser"
        : "Set up an AI model";
  return { text, step: { ...step, label } };
}
