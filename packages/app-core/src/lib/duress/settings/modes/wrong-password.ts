import type { DuressMode } from "./mode.js";

/**
 * The refusal a wrong password gets. The id stays `refuse`, the name callers
 * already pass; what it seals is `locked`.
 */
export const WRONG_PASSWORD = {
  id: "refuse",
  label: "Wrong password",
  opens: "nothing; it reads as a wrong password",
  consent:
    "I understand this looks like a wrong password. A failed unlock may look like refusing to comply and escalate the danger.",
  presentation: "locked",
  input: { kind: "none" },
} as const satisfies DuressMode;
