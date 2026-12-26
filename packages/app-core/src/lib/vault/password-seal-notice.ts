/**
 * Publish the password-seal refusal into the tray and continue.
 * Boot and vault switching use this so a sealed header does not brick the
 * page. A direct store call still throws for the caller to assert.
 */

import { setStatusNotice } from "../notices.js";
import {
  PasswordSealRefused,
  type MaybeWrapped,
  gateHeader,
} from "./password-seal-refusal.js";

/**
 * A header kept after the seal gate. `recreate` is the local signal that
 * this is a password or PIN wrap with no passkey road: the bytes stay so
 * boot does not treat the tomb as empty, and callers do not read them as
 * a header that can be opened.
 */
export type AdoptedSeal<T> = Readonly<{
  header: T;
  recreate: boolean;
}>;

/**
 * Keep a header the store just read.
 *
 * A legacy wrap publishes the tray summary and comes back with
 * `recreate: true`. A passkey road, including one beside a legacy wrap,
 * comes back with `recreate: false` and no refusal. `gateHeader` itself
 * still throws for a direct caller.
 */
export function adoptSealedHeader<T extends MaybeWrapped>(
  header: T,
  subjectId = "local",
): AdoptedSeal<T> {
  try {
    return { header: gateHeader(header, subjectId), recreate: false };
  } catch (error) {
    if (!acceptPasswordSealRefusal(error)) throw error;
    return { header, recreate: true };
  }
}

/** Show the tray notice when `error` is the password-seal refusal. */
export function acceptPasswordSealRefusal(error: unknown): boolean {
  if (!(error instanceof PasswordSealRefused)) return false;
  setStatusNotice(error.statusNotice());
  return true;
}

/** Run an open. A password wrap becomes a notice; every other error escapes. */
export function runVaultOpen(open: () => void): void {
  try {
    open();
  } catch (error) {
    if (!acceptPasswordSealRefusal(error)) throw error;
  }
}
