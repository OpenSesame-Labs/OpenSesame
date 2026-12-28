import type { Control } from "@opensesame/cua-password-reset/control-decision";
import { modelLabel } from "./observation";

type Field = Control & { autocomplete?: string };

// Only recognized, corroborated replacement fields get a canonical label.
// No selector, step, stored value or approved index is an input here.
export function semanticBoard(fields: readonly Field[]) {
  const board: Control[] = [];
  for (const field of fields) {
    let label = modelLabel(field.label);
    const { kind, filled } = field;
    if (kind === "password" && field.autocomplete === "new-password") {
      // Never erase conflicting or high-risk evidence before the policy sees it.
      if (
        label.length > 200 ||
        /\b(current|old|existing|code|otp|captcha|passkey|delete|cancel|remove|discard|disable|unknown|stop|abort|back|logout|pin|token|verification|security question)\b|sign out|log out|one.time/i.test(
          label,
        )
      )
        return null;
      if (/\bpassword\b/i.test(label)) {
        if (
          /\b(confirm|confirmation|repeat|again|retype|re-enter)\b/i.test(label)
        )
          label = "Confirm new password";
        else if (/\b(new|choose|create|set)\b/i.test(label))
          label = "New password";
      }
    }
    board.push({ kind, label, filled });
  }
  return board;
}
