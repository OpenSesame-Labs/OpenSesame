import { afterEach, describe, expect, it } from "vitest";
import { trimmedPasswordOrdinal } from "./tutorial-password-walk.mjs";
import { passwordWalkOrdinals } from "./tutorial-pepper.mjs";

describe("passwordWalkOrdinals", () => {
  const previous = process.env.TUTORIALS_RECOVERY;

  afterEach(() => {
    if (previous === undefined) delete process.env.TUTORIALS_RECOVERY;
    else process.env.TUTORIALS_RECOVERY = previous;
  });

  it("keeps the trimmed walk when recovery is unset", () => {
    delete process.env.TUTORIALS_RECOVERY;
    const first = 5;
    expect(passwordWalkOrdinals(first)).toEqual({
      passwordOptions: trimmedPasswordOrdinal(first, "password"),
      pepper: trimmedPasswordOrdinal(first, "password"),
      optionsBack: trimmedPasswordOrdinal(first, "username"),
      password: trimmedPasswordOrdinal(first, "password"),
      generate: trimmedPasswordOrdinal(first, "password"),
      save: trimmedPasswordOrdinal(first, "save"),
      copy: trimmedPasswordOrdinal(first, "copy"),
      generation: trimmedPasswordOrdinal(first, "save"),
      detail: trimmedPasswordOrdinal(first, "copy"),
    });
    const steps = passwordWalkOrdinals(first);
    expect(steps.generate).toBe(steps.password);
  });

  it("shifts the recovery pepper walk onto distinct non-trimmed ordinals", () => {
    process.env.TUTORIALS_RECOVERY = "1";
    const first = 5;
    const steps = passwordWalkOrdinals(first);
    const reserved = [
      trimmedPasswordOrdinal(first, "password"),
      trimmedPasswordOrdinal(first, "save"),
      trimmedPasswordOrdinal(first, "copy"),
    ];
    expect(steps.passwordOptions).toBe(first + 6);
    expect(steps.pepper).toBe(first + 7);
    expect(steps.password).toBe(first + 8);
    expect(steps.generate).toBe(first + 9);
    expect(steps.save).toBe(first + 10);
    expect(steps.copy).toBe(first + 11);
    const distinct = [
      steps.passwordOptions,
      steps.pepper,
      steps.password,
      steps.save,
      steps.copy,
    ];
    expect(new Set(distinct).size).toBe(distinct.length);
    for (const ordinal of distinct) expect(reserved).not.toContain(ordinal);
    expect(steps.pepper).not.toBe(steps.passwordOptions);
    expect(steps.password).not.toBe(steps.generate);
    expect(steps.optionsBack).toBe(steps.passwordOptions);
    expect(steps.generation).toBe(steps.generate);
    expect(steps.detail).toBe(steps.copy);
  });
});
