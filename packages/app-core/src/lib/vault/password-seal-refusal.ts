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
