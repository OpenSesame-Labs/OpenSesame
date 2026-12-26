/**
 * Ordinals of the trimmed first-password walk, counted from `vault.create`.
 *
 * name, username, password, save, copy. Generate is the password beat's
 * activation, not its own index. Password options and pepper are not beats
 * of this walk.
 */
export const TRIMMED_PASSWORD_OFFSET = {
  create: 0,
  name: 1,
  username: 2,
  password: 3,
  save: 4,
  copy: 5,
};

/** Absolute coach ordinal for one trimmed beat. */
export function trimmedPasswordOrdinal(first, beat) {
  const offset = TRIMMED_PASSWORD_OFFSET[beat];
  if (offset === undefined) {
    throw new Error(`unknown trimmed password beat: ${beat}`);
  }
  return first + offset;
}

/**
 * Offsets `TUTORIALS_RECOVERY=1` uses, counted from `vault.create`.
 *
 * The trimmed walk is create, name, username, password, save, copy.
 * Generate shares the password beat there. Recovery runs
 * `configurePassword` before save and copy: it inserts password-options
 * and pepper in front of password, so password moves by +2 from the
 * trimmed password slot (`first+3` → `first+5`). `editor.generate-password`
 * is its own beat between password and save, which shifts save and copy
 * by one more. Each of those beats has one ordinal. Empty-pepper `item.edit`
 * recovery uses `detail` past `copy` so the copy wait is not pre-satisfied.
 */
export const RECOVERY_PASSWORD_OFFSET = {
  passwordOptions: 3,
  pepper: 4,
  optionsBack: 3,
  password: 5,
  generate: 6,
  save: 7,
  copy: 8,
  generation: 6,
  detail: 9,
};

/** Absolute coach ordinal for one recovery beat. */
export function recoveryPasswordOrdinal(first, beat) {
  const offset = RECOVERY_PASSWORD_OFFSET[beat];
  if (offset === undefined) {
    throw new Error(`unknown recovery password beat: ${beat}`);
  }
  return first + offset;
}

/**
 * Beats `TUTORIALS_RECOVERY=1` inserts or shifts.
 *
 * Empty unless that flag is set. Offsets are unique and follow the walk:
 * password-options, pepper, password, `editor.generate-password`, save, copy.
 */
export function recoveryBeats(env = process.env) {
  if (env.TUTORIALS_RECOVERY !== "1") return [];
  return [
    {
      id: "password-options",
      offset: RECOVERY_PASSWORD_OFFSET.passwordOptions,
    },
    { id: "pepper", offset: RECOVERY_PASSWORD_OFFSET.pepper },
    { id: "password", offset: RECOVERY_PASSWORD_OFFSET.password },
    {
      id: "editor.generate-password",
      offset: RECOVERY_PASSWORD_OFFSET.generate,
    },
    { id: "save", offset: RECOVERY_PASSWORD_OFFSET.save },
    { id: "copy", offset: RECOVERY_PASSWORD_OFFSET.copy },
  ];
}

/**
 * Empty-pepper waits (`item.edit`, pepper options, save) are not a forward
 * beat. `item.copy-generated` stays at `copy`. One past copy is offset 6,
 * the same index as `RECOVERY_PASSWORD_OFFSET.generate` and `generation`.
 * Pepper and save repair would then sit on the generate beat
 * `generatePassword` already consumed. The sentinel is one past recovery
 * `detail`, after generate, save, and copy.
 */
export function pepperRecoveryOrdinal(first) {
  return recoveryPasswordOrdinal(first, "detail") + 1;
}

/**
 * Open the empty-pepper repair when `TUTORIALS_PEPPER_AFTER_GENERATE=1`.
 *
 * `saveAndCopyPassword` calls `recoverEmptyPepper` only through this gate.
 * A constant false left that repair unreachable. `TUTORIALS_RECOVERY=1`
 * alone inserts the forward pepper beats; it does not by itself request
 * the empty-slice repair. The trimmed walk sets neither flag.
 */
export function enterPepperRecovery(env = process.env) {
  return env.TUTORIALS_PEPPER_AFTER_GENERATE === "1";
}
