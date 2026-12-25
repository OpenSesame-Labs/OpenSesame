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
