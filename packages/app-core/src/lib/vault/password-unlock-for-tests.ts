/**
 * Legacy password unseal for a test or fixture that turned the allowance on.
 * Product UI must not import `runPasswordUnlockForTests`. Store entrypoints
 * do not call this helper.
 */

import type { VaultHeader } from "@opensesame/vault-core";
import { gateHeader, refusePasswordUnseal } from "./password-seal-refusal.js";
import { passwordSealLegacyAllowed } from "./password-seal-test-only.js";
import { unwrapPassword } from "./primary-unwrap.js";
import type { UnlockAttempt } from "./store-unlock-session.js";

export type PasswordUnlockTestHost = Readonly<{
  assertNotLockedOut: () => void;
  begin: () => UnlockAttempt;
  retired: (password: string) => Promise<boolean>;
  header: () => VaultHeader | null;
  recordFailedUnlock: () => void;
  openWithRaw: (
    raw: Uint8Array,
    miss: string | undefined,
    attempt: UnlockAttempt,
  ) => Promise<void>;
}>;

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
