/**
 * The only test boundary for a password-sealed vault.
 *
 * Product code must not import this module. Pages production UI is scanned
 * for `allowPasswordSealForTests` and `password-seal-test-only`. The flag
 * starts off. Vitest turns it on while this module loads, because the suites
 * seal fixtures with a password. A test that asserts the product refusal
 * calls `refusePasswordSealForTests`. Outside Vitest the flag stays off
 * unless a fixture imports `password-seal-test-install.js` first.
 */

function vitestAllowsLegacySeal(): boolean {
  if (typeof process === "undefined") return false;
  return process.env.VITEST === "true";
}

let legacyAllowed = vitestAllowsLegacySeal();

/** Let fixtures seal and open a password wrap. Never call this from product UI. */
export function allowPasswordSealForTests(): void {
  legacyAllowed = true;
}

/** Restore the product rule inside a test that asserts the refusal. */
export function refusePasswordSealForTests(): void {
  legacyAllowed = false;
}

/** True when this process may create, seal, or open a vault with a password. */
export function passwordSealLegacyAllowed(): boolean {
  return legacyAllowed;
}
