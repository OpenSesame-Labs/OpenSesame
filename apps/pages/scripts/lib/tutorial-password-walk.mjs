/**
 * Ordinals of the first-password walk, counted from `vault.create`.
 *
 * name, username, password, save, copy. Generate is the password beat's
 * activation, not its own index. The walk no longer opens password options
 * or pepper: those beats are not in the guide, so there is no second set of
 * ordinals to keep clear of.
 */
export const TRIMMED_PASSWORD_OFFSET = {
  create: 0,
  name: 1,
  username: 2,
  password: 3,
  save: 4,
  copy: 5,
};

/** Absolute coach ordinal for one beat. */
export function trimmedPasswordOrdinal(first, beat) {
  const offset = TRIMMED_PASSWORD_OFFSET[beat];
  if (offset === undefined) {
    throw new Error(`unknown trimmed password beat: ${beat}`);
  }
  return first + offset;
}

/**
 * The walk's length for the meter: its last beat. `first` is the
 * `vault.create` step, so the count is read from the same table the steps
 * are, and never written as a second number that can drift.
 */
export function trimmedPasswordTotal(first) {
  return trimmedPasswordOrdinal(first, "copy");
}
