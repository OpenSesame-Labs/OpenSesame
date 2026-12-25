import { describe, expect, it } from "vitest";
import {
  TRIMMED_PASSWORD_OFFSET,
  enterPepperRecovery,
  pepperRecoveryOrdinal,
  recoveryBeats,
  trimmedPasswordOrdinal,
} from "./tutorial-password-walk.mjs";

describe("trimmed password walk ordinals", () => {
  it("keeps copy on the shortened walk and gives recovery no colliding beats", () => {
    const first = 5;
    const reserved = [
      trimmedPasswordOrdinal(first, "password"),
      trimmedPasswordOrdinal(first, "save"),
      trimmedPasswordOrdinal(first, "copy"),
    ];
    expect(reserved).toEqual([first + 3, first + 4, first + 5]);
    expect(new Set(reserved).size).toBe(reserved.length);
    expect(trimmedPasswordOrdinal(first, "copy")).toBe(
      first + TRIMMED_PASSWORD_OFFSET.copy,
    );
    const inserted = recoveryBeats({ TUTORIALS_RECOVERY: "1" });
    expect(inserted).toEqual([]);
    for (const beat of inserted) {
      expect(reserved).not.toContain(first + beat.offset);
    }
    expect(pepperRecoveryOrdinal(first)).not.toBe(
      trimmedPasswordOrdinal(first, "copy"),
    );
    expect(reserved).not.toContain(pepperRecoveryOrdinal(first));
  });

  it("does not enter pepper recovery on trimmed ordinals", () => {
    expect(enterPepperRecovery()).toBe(false);
    expect(enterPepperRecovery({ TUTORIALS_RECOVERY: "1" })).toBe(false);
    expect(enterPepperRecovery({ TUTORIALS_PEPPER_AFTER_GENERATE: "1" })).toBe(
      false,
    );
    expect(
      enterPepperRecovery({
        TUTORIALS_RECOVERY: "1",
        TUTORIALS_PEPPER_AFTER_GENERATE: "1",
      }),
    ).toBe(false);
  });
});
