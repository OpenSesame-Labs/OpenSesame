/**
 * Legacy password unseal. `VaultStore.unlock` calls this only after the test
 * allowance is on. Product UI must not import `runPasswordUnlockForTests`.
 */

import type { VaultHeader } from "@opensesame/vault-core";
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
    await unwrapPassword(header, password, record),
    undefined,
    attempt,
  );
}
