/**
 * Policy for a new ordinary unlock secret: the PIN or master-password floor,
 * then the duress collision check. A secret equal to an enrolled duress code
 * would be matched by the trigger before any unwrap and open the decoy in
 * place of this vault, every time — so it is refused where it is set, as the
 * trigger is refused when it equals an existing secret.
 *
 * A password must not create, seal, or open a vault in product code. Tests
 * may opt in through `allowPasswordSealForTests`.
 */

import type { VaultHeader } from "@opensesame/vault-core";
import { assertNotDuressCode } from "../duress/store/duress-code-probe.js";
import { setStatusNotice } from "../notices.js";
import { assertMasterPasswordPolicy } from "./prefs.js";
import { unwrapPassword } from "./primary-unwrap.js";
import type { UnlockAttempt } from "./store-unlock-session.js";
import { assertPinPolicy } from "./unlock-methods.js";

export async function assertNewPin(pin: string): Promise<void> {
  assertPinPolicy(pin);
  await assertNotDuressCode(pin);
}

export async function assertNewPassword(password: string): Promise<void> {
  assertMasterPasswordPolicy(password);
  await assertNotDuressCode(password);
}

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

export const PASSWORD_SEAL_REFUSED = "vault.password_seal.refused";

export const PASSWORD_SEAL_REFUSED_SUMMARY =
  "A password cannot create, seal, or open a vault.";

export const PASSWORD_SEAL_REFUSED_DETAIL =
  "Open this vault with a passkey. A password saved on an item inside the vault is unchanged.";

export type PasswordSealNotice = Readonly<{
  event_type: typeof PASSWORD_SEAL_REFUSED;
  severity: "error";
  state: "firing";
  subject_kind: "vault";
  subject_id: string;
  summary: typeof PASSWORD_SEAL_REFUSED_SUMMARY;
  detail: typeof PASSWORD_SEAL_REFUSED_DETAIL;
  payload: Readonly<{ secrets_returned: false; seal: "passkey" }>;
}>;

export type PasswordSealStatusNotice = Readonly<{
  id: "vault:password-seal-refused";
  tone: "err";
  title: "Vault";
  body: typeof PASSWORD_SEAL_REFUSED_SUMMARY;
}>;

type MaybeWrapped = { kdf?: unknown; wrap?: unknown } | null;

/** Notification-ready refusal. `message` is the summary a form already shows. */
export class PasswordSealRefused extends Error {
  readonly code = PASSWORD_SEAL_REFUSED;
  readonly event_type = PASSWORD_SEAL_REFUSED;
  readonly severity = "error" as const;
  readonly state = "firing" as const;
  readonly subject_kind = "vault" as const;
  readonly subject_id: string;
  readonly summary = PASSWORD_SEAL_REFUSED_SUMMARY;
  readonly detail = PASSWORD_SEAL_REFUSED_DETAIL;
  readonly payload = { secrets_returned: false, seal: "passkey" } as const;

  constructor(subjectId = "local") {
    super(PASSWORD_SEAL_REFUSED_SUMMARY);
    this.name = "PasswordSealRefused";
    this.subject_id = subjectId;
  }

  notice(): PasswordSealNotice {
    return {
      event_type: this.event_type,
      severity: this.severity,
      state: this.state,
      subject_kind: this.subject_kind,
      subject_id: this.subject_id,
      summary: this.summary,
      detail: this.detail,
      payload: this.payload,
    };
  }

  statusNotice(): PasswordSealStatusNotice {
    return {
      id: "vault:password-seal-refused",
      tone: "err",
      title: "Vault",
      body: this.summary,
    };
  }
}

/** Throw when product code tries to create, seal, or unseal with a password. */
export function refusePasswordUnseal(subjectId = "local"): void {
  if (!passwordSealLegacyAllowed()) throw new PasswordSealRefused(subjectId);
}

/**
 * Accept a header read from disk, or throw when it carries a password wrap.
 * A missing header is not a password wrap. A record without both `kdf` and
 * `wrap` stays. The test allowance is the only bypass.
 */
export function gateHeader<T extends MaybeWrapped>(
  header: T,
  subjectId = "local",
): T {
  if (header?.kdf && header.wrap && !passwordSealLegacyAllowed()) {
    throw new PasswordSealRefused(subjectId);
  }
  return header;
}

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

/** Legacy password unseal when the test allowance is on. */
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
