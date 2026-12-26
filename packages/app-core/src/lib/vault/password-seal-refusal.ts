/**
 * A password must not create, seal, or open a vault.
 *
 * The error is shaped like a security notice (ADR 0080): value-blind, with
 * `secrets_returned: false`, so a publisher can forward `notice()` and the
 * tray can show `statusNotice()`. An item password stored inside an open
 * vault is a different fact and is not this error.
 */

import { passwordSealLegacyAllowed } from "./password-seal-test-only.js";

export const PASSWORD_SEAL_REFUSED = "vault.password_seal.refused";

export const PASSWORD_SEAL_REFUSED_SUMMARY =
  "A password cannot create, seal, or open a vault.";

export const PASSWORD_SEAL_REFUSED_DETAIL =
  "Recreate it with a passkey. That destroys this vault on this device. A password saved on an item is not a vault seal.";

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

type SealRecord = {
  kind?: unknown;
  legacy?: unknown;
  proofStatus?: unknown;
};

/**
 * Enough of a header to tell a passkey road from a password or PIN wrap.
 * Item passwords are not on the header and are not this shape.
 */
export type MaybeWrapped = {
  kdf?: unknown;
  wrap?: unknown;
  unlocks?: {
    passkey?: unknown;
    passkeys?: unknown;
    pin?: unknown;
  };
  protection?: { records?: readonly SealRecord[] };
} | null;

function hasPasskeyUnlock(header: NonNullable<MaybeWrapped>): boolean {
  const unlocks = header.unlocks;
  if (unlocks?.passkey) return true;
  if (Array.isArray(unlocks?.passkeys) && unlocks.passkeys.length > 0) {
    return true;
  }
  const records = header.protection?.records;
  if (!Array.isArray(records)) return false;
  return records.some(
    (record) =>
      record.kind === "webauthn-prf" &&
      record.legacy !== true &&
      record.proofStatus === "verified",
  );
}

/**
 * A password wrap, a PIN wrap, or both, and no passkey that can open the
 * header. A passkey beside either wrap is a usable unlock, so the header
 * is not refused.
 */
export function legacyWrapOnly(header: MaybeWrapped): boolean {
  if (!header || hasPasskeyUnlock(header)) return false;
  return Boolean((header.kdf && header.wrap) || header.unlocks?.pin);
}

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
 * Accept a header read from disk, or throw when its only seal is a password
 * or PIN wrap. A missing header is not that wrap. A header with a passkey
 * unlock — including one that also carries a legacy wrap — stays, so the
 * passkey can still open it. The test allowance is the only bypass.
 */
export function gateHeader<T extends MaybeWrapped>(
  header: T,
  subjectId = "local",
): T {
  if (legacyWrapOnly(header) && !passwordSealLegacyAllowed()) {
    throw new PasswordSealRefused(subjectId);
  }
  return header;
}
