/**
 * Publish the password-seal refusal into the tray and continue.
 * Boot and vault switching use this so a sealed header does not brick the
 * page. A direct store call still throws for the caller to assert.
 */

import { setStatusNotice } from "../notices.js";
import { PasswordSealRefused, gateHeader } from "./password-seal-refusal.js";

type MaybeWrapped = { kdf?: unknown; wrap?: unknown } | null;

/**
 * Keep a header the store just read.
 *
 * A password wrap publishes the tray summary and the header stays, so boot
 * does not treat the tomb as empty and does not throw out of the constructor.
 * `gateHeader` itself still throws for a direct caller.
 */
export function adoptSealedHeader<T extends MaybeWrapped>(
  header: T,
  subjectId = "local",
): T {
  try {
    return gateHeader(header, subjectId);
  } catch (error) {
    if (!acceptPasswordSealRefusal(error)) throw error;
    return header;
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
