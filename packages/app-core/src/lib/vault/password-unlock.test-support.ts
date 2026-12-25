/**
 * Harness-only password vault open. Product `VaultStore.unlock` always refuses.
 */
import type { VaultStore } from "./store.js";
import {
  allowPasswordSealForTests,
  gateHeader,
  type PasswordUnlockTestHost,
  passwordSealLegacyAllowed,
  refusePasswordSealForTests,
  refusePasswordUnseal,
} from "./unlock-secret-guard.js";
import { unwrapPassword } from "./primary-unwrap.js";
import { unlockVaultWithPasswordForTests } from "./password-unlock.test-support.js";

export async function runPasswordUnlockForTests(
  password: string,
  host: PasswordUnlockTestHost,
): Promise<void> {
  if (!passwordSealLegacyAllowed()) refusePasswordUnseal();
  host.assertNotLockedOut();
  const attempt = host.begin();
  if (await host.retired(password)) return;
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
  const allowed = passwordSealLegacyAllowed();
  if (!allowed) allowPasswordSealForTests();
  try {
    await runPasswordUnlockForTests(password, store.passwordUnlockTestHost());
  } finally {
    if (!allowed) refusePasswordSealForTests();
  }
}

/** Seal a vault with a password in harness tests only. */
export async function createVaultWithPasswordForTests(
  store: VaultStore,
  password: string,
  hint?: string,
): Promise<void> {
  allowPasswordSealForTests();
  try {
    await store.create(password, hint);
  } finally {
    refusePasswordSealForTests();
  }
}