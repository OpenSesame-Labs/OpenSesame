import { describe, expect, it } from "vitest";
import {
  RECOVERY_PASSWORD_OFFSET,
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
    expect(recoveryBeats({})).toEqual([]);
    const inserted = recoveryBeats({ TUTORIALS_RECOVERY: "1" });
    expect(inserted.map((beat) => beat.id)).toEqual([
      "password-options",
      "pepper",
      "password",
      "editor.generate-password",
      "save",
      "copy",
    ]);
    const offsets = inserted.map((beat) => beat.offset);
    expect(offsets).toEqual([3, 4, 5, 6, 7, 8]);
    expect(new Set(offsets).size).toBe(offsets.length);
    // Two beats are inserted before password, so it moves by +2 from the
    // trimmed password slot and stays ahead of save and copy.
    expect(inserted.find((beat) => beat.id === "password")?.offset).toBe(
      TRIMMED_PASSWORD_OFFSET.password + 2,
    );
    for (let index = 1; index < offsets.length; index += 1) {
      expect(offsets[index]).toBeGreaterThan(offsets[index - 1] ?? -1);
    }
    const sentinel = pepperRecoveryOrdinal(first);
    expect(sentinel).not.toBe(trimmedPasswordOrdinal(first, "copy"));
    expect(reserved).not.toContain(sentinel);
    // copy+1 is offset 6, the generate beat. Empty-pepper waits must not
    // land on a beat generatePassword already consumed.
    expect(sentinel).not.toBe(first + RECOVERY_PASSWORD_OFFSET.generate);
    expect(sentinel).not.toBe(first + 6);
    expect(offsets.map((offset) => first + offset)).not.toContain(sentinel);
    expect(sentinel).not.toBe(first + RECOVERY_PASSWORD_OFFSET.detail);
    expect(sentinel).toBeGreaterThan(first + RECOVERY_PASSWORD_OFFSET.copy);
  });

  it("opens empty-pepper recovery when that repair is requested", () => {
    expect(enterPepperRecovery({})).toBe(false);
    expect(enterPepperRecovery({ TUTORIALS_RECOVERY: "1" })).toBe(false);
    expect(enterPepperRecovery({ TUTORIALS_PEPPER_AFTER_GENERATE: "1" })).toBe(
      true,
    );
    expect(
      enterPepperRecovery({
        TUTORIALS_RECOVERY: "1",
        TUTORIALS_PEPPER_AFTER_GENERATE: "1",
      }),
    ).toBe(true);
  });
});
