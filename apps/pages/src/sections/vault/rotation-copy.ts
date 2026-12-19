import type { itemRotationMode } from "@opensesame/vault-core";

type ItemRotationMode = ReturnType<typeof itemRotationMode>;

/** What rotation is, said once at the top of the panel in every mode. */
export function rotationSummary(mode: ItemRotationMode): string | null {
  if (mode === "automatic")
    return "Rotation swaps this password for a new one on the website, so an old copy that leaked stops working.";
  if (mode === "manual")
    return "Rotation replaces this secret with a new one, so an old copy that leaked stops working.";
  return null;
}

/**
 * What happens next with what is installed now. Default installs no password
 * reset, so a schedule that is on still changes nothing until it is turned on.
 */
export function rotationNextStep(passwordResetOn: boolean): string {
  return passwordResetOn
    ? "When a rotation comes due, Password reset changes it on the website for you."
    : "Password reset is off, so nothing changes the password yet. A rotation that comes due waits here until you turn it on.";
}

export const PASSWORD_RESET_SETTINGS =
  "/settings/features#feature-password-reset";
