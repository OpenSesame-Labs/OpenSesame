/**
 * High-entropy independent root recovery key (distinct from app OTP recovery codes).
 */

import { asBufferSource } from "@opensesame/os-domain";
import {
  type ProtectionContext,
  ROOT_KEY_BYTES,
  type RecoveryKeyProtectorRecord,
  type SealedBlobV1,
  b64ToBytes,
  bytesToB64,
} from "@opensesame/vault-core";
import { openRootCapsule, sealRootCapsule } from "./capsule.js";
import { ProtectionError } from "./errors.js";
import { newProtectorId } from "./ids.js";

const RECOVERY_INFO = new TextEncoder().encode(
  "opensesame/vault/recovery-key/v1",
);

async function kekFromRecoverySecret(secret: Uint8Array): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey(
    "raw",
    asBufferSource(secret),
    "HKDF",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: new Uint8Array(32),
      info: RECOVERY_INFO,
    },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

export type GeneratedRecoveryKey = {
  /** Shown once — caller must present export ceremony. */
  secret: string;
  record: RecoveryKeyProtectorRecord;
  wrap: SealedBlobV1;
};

export async function enrollRecoveryKey(input: {
  context: ProtectionContext;
  rootKey: Uint8Array;
}): Promise<GeneratedRecoveryKey> {
  if (input.rootKey.byteLength !== ROOT_KEY_BYTES) {
    throw new ProtectionError(
      "invalid_key_length",
      `Root key must be ${ROOT_KEY_BYTES} bytes.`,
    );
  }
  const secret = newRecoverySecret();
  const fingerprint = await crypto.subtle.digest(
    "SHA-256",
    asBufferSource(secret),
  );
  const kek = await kekFromRecoverySecret(secret);
  const protectorId = newProtectorId("recovery-key");
  const context: ProtectionContext = { ...input.context, protectorId };
  const wrap = await sealRootCapsule(kek, context, input.rootKey);
  const record: RecoveryKeyProtectorRecord = {
    kind: "recovery-key",
    protectorId,
    wrap,
    fingerprintB64: bytesToB64(new Uint8Array(fingerprint).slice(0, 8)),
    proofStatus: "verified",
  };
  return { secret: formatRecoverySecret(secret), record, wrap };
}

export async function openWithRecoveryKey(input: {
  context: ProtectionContext;
  record: RecoveryKeyProtectorRecord;
  secret: string;
}): Promise<Uint8Array> {
  const secret = parseRecoverySecret(input.secret);
  try {
    const kek = await kekFromRecoverySecret(secret);
    return openRootCapsule(kek, input.context, input.record.wrap);
  } finally {
    secret.fill(0);
  }
}

/*
 * The recovery key as a person reads it, writes it down and types it back:
 * 160 random bits in Crockford base32, eight groups of four (ADR 0232).
 *
 * The alphabet leaves out I, L, O and U, and a typed I, L or O is read as the
 * digit it looks like, so a key copied by hand from paper still opens. Keys
 * made before this were 32 bytes of base64 in a downloaded file; those are
 * read as they always were.
 */

const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const CODE_BYTES = 20;
const CODE_LENGTH = 32;
const GROUP = 4;

export function newRecoverySecret(): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(CODE_BYTES));
}

/** `ABCD-EFGH-…`, eight groups of four. */
export function formatRecoverySecret(secret: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let code = "";
  for (const byte of secret) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      code += ALPHABET[(value >>> bits) & 31];
    }
    value &= (1 << bits) - 1;
  }
  return (code.match(new RegExp(`.{1,${GROUP}}`, "g")) ?? []).join("-");
}

function decodeCode(typed: string): Uint8Array | null {
  const code = typed
    .replace(/[\s-]/g, "")
    .toUpperCase()
    .replace(/[IL]/g, "1")
    .replace(/O/g, "0");
  if (code.length !== CODE_LENGTH) return null;
  const secret = new Uint8Array(CODE_BYTES);
  let bits = 0;
  let value = 0;
  let at = 0;
  for (const char of code) {
    const digit = ALPHABET.indexOf(char);
    if (digit < 0) return null;
    value = (value << 5) | digit;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      secret[at++] = (value >>> bits) & 0xff;
      value &= (1 << bits) - 1;
    }
  }
  return secret;
}

/** The secret behind whatever was typed or pasted: a code, or an older key. */
export function parseRecoverySecret(typed: string): Uint8Array {
  return decodeCode(typed) ?? b64ToBytes(typed.trim());
}
