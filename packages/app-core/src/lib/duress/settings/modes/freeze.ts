import { extendHold } from "../../hold/record.js";
import { isJsonObject } from "../../json-boundary.js";
import type { EffectRunner } from "./effects.js";
import type { DuressMode } from "./mode.js";

/**
 * Refused like a wrong password, and then this device refuses the vault's real
 * credentials for 1, 24 or 72 hours (ADR 0168). The hold is the device's clock
 * and its own storage: it can be lengthened but not shortened from here.
 */
export const FREEZE = {
  id: "freeze",
  label: "Freeze for a while",
  opens:
    "nothing; it reads as a wrong password, then real credentials are refused for a while",
  consent:
    "I understand this blocks all unlocks for the time I choose. I can’t cancel it. Changing the device clock can end the block early. A failed unlock may look like refusing to comply and escalate the danger.",
  presentation: "locked",
  input: {
    kind: "choice",
    id: "freeze_hours",
    label: "Refuse real credentials for",
    options: [
      { value: "1", label: "1 hour" },
      { value: "24", label: "24 hours" },
      { value: "72", label: "72 hours" },
    ],
  },
  plan: (extras) => ({
    effect: "freeze",
    body: { hours: Number(extras.freeze_hours) },
  }),
} as const satisfies DuressMode;

/**
 * Writes the hold, before the refusal is shown. A body that is not one of the
 * three durations does nothing, and a write storage refuses records nothing
 * (see `extendHold`): the code is then refused like a wrong password and the
 * device is not held.
 */
export const FREEZE_RUNNER: EffectRunner = {
  phase: "on_match",
  run: async (body) => {
    await extendHold(isJsonObject(body) ? body.hours : undefined);
  },
};
