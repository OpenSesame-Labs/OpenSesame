import { afterEach, describe, expect, it } from "vitest";
import {
  pepperRecoveryOrdinal,
  trimmedPasswordOrdinal,
} from "./tutorial-password-walk.mjs";
import {
  emptyPepperRecoveryOrdinals,
  passwordWalkOrdinals,
} from "./tutorial-pepper.mjs";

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

  it("inserts the recovery walk before save and copy without shared beats", () => {
    process.env.TUTORIALS_RECOVERY = "1";
    const first = 5;
    const steps = passwordWalkOrdinals(first);
    const reserved = [
      trimmedPasswordOrdinal(first, "password"),
      trimmedPasswordOrdinal(first, "save"),
      trimmedPasswordOrdinal(first, "copy"),
    ];
    expect(steps.passwordOptions).toBe(first + 3);
    expect(steps.pepper).toBe(first + 4);
    expect(steps.password).toBe(first + 5);
    expect(steps.generate).toBe(first + 6);
    expect(steps.save).toBe(first + 7);
    expect(steps.copy).toBe(first + 8);
    expect(steps.password).toBe(trimmedPasswordOrdinal(first, "password") + 2);
    const distinct = [
      steps.passwordOptions,
      steps.pepper,
      steps.password,
      steps.generate,
      steps.save,
      steps.copy,
    ];
    expect(new Set(distinct).size).toBe(distinct.length);
    expect(steps.passwordOptions).toBeLessThan(steps.password);
    expect(steps.pepper).toBeLessThan(steps.password);
    expect(steps.generate).toBeLessThan(steps.save);
    expect(steps.save).toBeLessThan(steps.copy);
    for (const ordinal of [steps.save, steps.copy]) {
      expect(reserved).not.toContain(ordinal);
    }
    expect(steps.pepper).not.toBe(steps.passwordOptions);
    expect(steps.password).not.toBe(steps.generate);
    expect(steps.optionsBack).toBe(steps.passwordOptions);
    expect(steps.generation).toBe(steps.generate);
    expect(steps.detail).toBe(first + 9);
    expect(steps.detail).not.toBe(steps.copy);
  });
});

describe("recoverEmptyPepper ordinals", () => {
  const previous = process.env.TUTORIALS_RECOVERY;

  afterEach(() => {
    if (previous === undefined) delete process.env.TUTORIALS_RECOVERY;
    else process.env.TUTORIALS_RECOVERY = previous;
  });

  it("keeps every wait on the pepper-recovery sentinel when recovery is unset", () => {
    delete process.env.TUTORIALS_RECOVERY;
    const first = 5;
    const sentinel = pepperRecoveryOrdinal(first);
    expect(emptyPepperRecoveryOrdinals(first)).toEqual({
      editOrdinal: sentinel,
      pepperOrdinal: sentinel,
      saveOrdinal: sentinel,
    });
  });

  it("uses the pepper-recovery sentinel for pepper and save during recovery", () => {
    process.env.TUTORIALS_RECOVERY = "1";
    const first = 5;
    const steps = passwordWalkOrdinals(first);
    const sentinel = pepperRecoveryOrdinal(first);
    const ordinals = emptyPepperRecoveryOrdinals(first);
    expect(ordinals.editOrdinal).toBe(steps.detail);
    expect(ordinals.pepperOrdinal).toBe(sentinel);
    expect(ordinals.saveOrdinal).toBe(sentinel);
    expect(ordinals.pepperOrdinal).not.toBe(steps.pepper);
    expect(ordinals.saveOrdinal).not.toBe(steps.save);
  });
});
