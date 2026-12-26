/**
 * Harness-only password vault open. Product `VaultStore.unlock` always refuses.
 */

import { WrongPasswordError } from "@opensesame/vault-core";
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
  // Set only once the open is real, so the finally below ends the session on
  // every error path without ever closing an open vault.
  let opened = false;
  try {
    // Live before a retired record is consulted. A retained hash is not an
    // open: a live record locked the vault and opened the isolated decoy,
    // and that decoy open is the only success the record can claim. One
    // that left the session locked is a miss — it must not fall through to
    // a second open against whatever tomb the trap switched to. A miss
    // (no record) stays on this attempt and still has to check, unwrap,
    // and open.
    attempt.check();
    if (await host.retired(password)) {
      if (host.opened()) {
        opened = true;
        return;
      }
      throw new WrongPasswordError("That password does not open this vault.");
    }
    attempt.check();
    const header = host.header();
    if (!header) throw new Error("There is no vault on this device yet.");
    const record = () => {
      attempt.check();
      host.recordFailedUnlock();
    };
    // `unwrapPassword` verifies the wrap; a resolved `openWithRaw` after it
    // is the key opening the vault (a second step may still be pending).
    await host.openWithRaw(
      await unwrapPassword(gateHeader(header), password, record),
      undefined,
      attempt,
    );
    opened = true;
  } finally {
    if (!opened) host.close(attempt);
  }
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
