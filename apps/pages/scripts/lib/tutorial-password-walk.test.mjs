import { describe, expect, it } from "vitest";
import {
  TRIMMED_PASSWORD_OFFSET,
  trimmedPasswordOrdinal,
  trimmedPasswordTotal,
} from "./tutorial-password-walk.mjs";

describe("the first-password walk's ordinals", () => {
  it("counts name, username, password, save and copy from vault.create", () => {
    const first = 5;
    expect(TRIMMED_PASSWORD_OFFSET).toEqual({
      create: 0,
      name: 1,
      username: 2,
      password: 3,
      save: 4,
      copy: 5,
    });
    const beats = Object.keys(TRIMMED_PASSWORD_OFFSET).map((beat) =>
      trimmedPasswordOrdinal(first, beat),
    );
    expect(beats).toEqual([
      first,
      first + 1,
      first + 2,
      first + 3,
      first + 4,
      first + 5,
    ]);
    // Generate shares the password beat: it is that step's activation.
    expect(trimmedPasswordOrdinal(first, "password")).toBeLessThan(
      trimmedPasswordOrdinal(first, "save"),
    );
  });

  it("refuses a beat the walk does not have", () => {
    expect(() => trimmedPasswordOrdinal(2, "passwordOptions")).toThrow(
      /unknown trimmed password beat/,
    );
    expect(() => trimmedPasswordOrdinal(2, "generate")).toThrow(
      /unknown trimmed password beat/,
    );
  });

  it("reads the meter's length from the walk's last beat", () => {
    // The first item's offer is step 1 and `vault.create` is step 2, so the
    // walk is seven steps: the number the checker used to carry by hand.
    expect(trimmedPasswordTotal(2)).toBe(7);
    expect(trimmedPasswordTotal(2)).toBe(trimmedPasswordOrdinal(2, "copy"));
  });
});
