import type { PasswordResetReadinessSnapshot } from "@opensesame/app-core/lib/password-reset/vault-ui-seam.js";
import type { itemRotationMode } from "@opensesame/vault-core";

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

/**
 * What is still missing before Password reset can change the password, and
 * the Settings row that fixes it — the same rows the bell-tray prompt opens.
 * Default installs no password reset, so `feature-off` is what most see.
 */
export const ROTATION_GAP = {
  "feature-off": {
    text: "Password reset is off, so nothing changes the password yet. A rotation that comes due waits here until you turn it on.",
    action: "Turn on password reset",
    to: "/settings/features#feature-password-reset",
  },
  runtime: {
    text: "Password reset has no computer-use runtime to sign in with yet, so a rotation that comes due waits here.",
    action: "Connect a runtime",
    to: "/settings/integrations#integration-password-reset",
  },
  model: {
    text: "Password reset has no model chosen yet, so a rotation that comes due waits here.",
    action: "Choose a model",
    to: "/settings/features#feature-ai",
  },
} satisfies Record<
  PasswordResetGap,
  { text: string; action: string; to: string }
>;
