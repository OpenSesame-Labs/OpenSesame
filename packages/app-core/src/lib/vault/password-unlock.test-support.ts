/**
 * Harness-only password vault open. Product `VaultStore.unlock` always refuses.
 */

import { unwrapPassword } from "./primary-unwrap.js";
import type { VaultStore } from "./store.js";
import {
  type PasswordUnlockTestHost,
  allowPasswordSealForTests,
  gateHeader,
  passwordSealLegacyAllowed,
  refusePasswordSealForTests,
  refusePasswordUnseal,
} from "./unlock-secret-guard.js";

/**
 * Nested harness seals share one allowance. The outermost acquire turns the
 * flag on; a later release must not clear it while another seal is still in
 * the try. `refusePasswordSealForTests` stays an absolute reset for afterEach.
 */
let sealHolds = 0;
let sealOwned = false;

async function withPasswordSealForTests<T>(run: () => Promise<T>): Promise<T> {
  if (sealHolds === 0 && !passwordSealLegacyAllowed()) {
    allowPasswordSealForTests();
    sealOwned = true;
  }
  sealHolds += 1;
  try {
    return await run();
  } finally {
    sealHolds -= 1;
    if (sealHolds === 0 && sealOwned) {
      sealOwned = false;
      refusePasswordSealForTests();
    }
  }
}

export async function runPasswordUnlockForTests(
  password: string,
  host: PasswordUnlockTestHost,
): Promise<void> {
  if (!passwordSealLegacyAllowed()) refusePasswordUnseal();
  host.assertNotLockedOut();
  const attempt = host.begin();
  // Live before a retired record is consulted. A retained hash is not an
  // open: return only when `retired` left a session unlocked. That path
  // locks this attempt, so do not check it again. A miss stays on this
  // attempt and still has to check, unwrap, and open.
  attempt.check();
  if ((await host.retired(password)) && host.opened()) return;
  attempt.check();
  const header = host.header();
  if (!header) throw new Error("There is no vault on this device yet.");
  const record = () => {
    attempt.check();
    host.recordFailedUnlock();
  };
  await host.openWithRaw(
    await unwrapPassword(gateHeader(header), password, record),
    undefined,
    attempt,
  );
}

/** Open with a password wrap when the suite has called `allowPasswordSealForTests`. */
export async function unlockVaultWithPasswordForTests(
  store: VaultStore,
  password: string,
): Promise<void> {
  await withPasswordSealForTests(() =>
    runPasswordUnlockForTests(password, store.passwordUnlockTestHost()),
  );
}

/** Seal a vault with a password in harness tests only. */
export async function createVaultWithPasswordForTests(
  store: VaultStore,
  password: string,
  hint?: string,
): Promise<void> {
  await withPasswordSealForTests(() => store.create(password, hint));
}
