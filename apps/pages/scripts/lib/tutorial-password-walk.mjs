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
 * Beats `TUTORIALS_RECOVERY=1` may insert.
 *
 * The trimmed guide has no password-options or pepper step. Inserting them
 * used the same ordinals as password, save, and copy (`first+3` through
 * `first+5`). Recovery therefore adds nothing, and the copy beat stays the
 * trimmed ordinal.
 */
export function recoveryBeats(env = process.env) {
  if (env.TUTORIALS_RECOVERY === "1") return [];
  return [];
}

/**
 * Empty-pepper waits (`item.edit`, pepper options, save) are not the trimmed
 * copy beat. `item.copy-generated` stays at `copy`. Sharing that index let
 * recovery satisfy the copy wait.
 */
export function pepperRecoveryOrdinal(first) {
  return trimmedPasswordOrdinal(first, "copy") + 1;
}

/**
 * The trimmed walk does not enter pepper recovery.
 *
 * `TUTORIALS_RECOVERY=1` used to run `configurePassword` (password options
 * and pepper) on the password, save, and copy ordinals. Those steps were
 * removed. `TUTORIALS_PEPPER_AFTER_GENERATE=1` is that same recovery path.
 * Neither runs while the walk uses trimmed ordinals.
 */
export function enterPepperRecovery(env = process.env) {
  if (env.TUTORIALS_RECOVERY === "1") return false;
  if (env.TUTORIALS_PEPPER_AFTER_GENERATE === "1") return false;
  return false;
}
