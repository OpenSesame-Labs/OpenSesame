/**
 * Bank-account fields. IBAN and ABA checksums are the vault-core ones;
 * this module only groups what the person sees.
 */

import {
  abaValid,
  checksumEvmAddress,
  validEvmAddress,
  validIban,
} from "@opensesame/vault-core";
import {
  contextValue,
  digitsOnly,
  groupEvery,
  maskedFormatter,
  normalizeCountryCode,
  numericAttributes,
  statusValidation,
  textAttributes,
  validInput,
} from "./generic.js";
import type { FieldFormatter, FieldValidation } from "./index.js";

/** ISO 13616 lengths. Unknown countries fall back to the 15–34 range. */
const IBAN_LENGTHS: ReadonlyMap<string, number> = new Map(
  Object.entries({
    AD: 24,
    AE: 23,
    AL: 28,
    AT: 20,
    AZ: 28,
    BA: 20,
    BE: 16,
    BG: 22,
    BH: 22,
    BI: 27,
    BR: 29,
    BY: 28,
    CH: 21,
    CR: 22,
    CY: 28,
    CZ: 24,
    DE: 22,
    DJ: 27,
    DK: 18,
    DO: 28,
    EE: 20,
    EG: 29,
    ES: 24,
    FI: 18,
    FK: 18,
    FO: 18,
    FR: 27,
    GB: 22,
    GE: 22,
    GI: 23,
    GL: 18,
    GR: 27,
    GT: 28,
    HN: 28,
    HR: 21,
    HU: 28,
    IE: 22,
    IL: 23,
    IQ: 23,
    IS: 26,
    IT: 27,
    JO: 30,
    KW: 30,
    KZ: 20,
    LB: 28,
    LC: 32,
    LI: 21,
    LT: 20,
    LU: 20,
    LV: 21,
    MA: 28,
    LY: 25,
    MC: 27,
    MD: 24,
    ME: 22,
    MK: 19,
    MN: 20,
    MR: 27,
    MT: 31,
    MU: 30,
    NI: 28,
    NL: 18,
    NO: 15,
    PK: 24,
    PL: 28,
    PS: 29,
    PT: 25,
    QA: 29,
    RO: 24,
    RS: 22,
    SA: 24,
    SC: 31,
    SD: 18,
    SE: 24,
    SI: 19,
    SK: 24,
    SM: 27,
    ST: 25,
    SV: 28,
    TL: 23,
    TN: 24,
    TR: 26,
    UA: 29,
    VA: 22,
    VG: 24,
    XK: 20,
  }),
);

/** The IBAN length a country issues, or undefined for one not listed. */
export function ibanLength(country: string): number | undefined {
  return IBAN_LENGTHS.get(country);
}

function ibanMax(soFar: string): number {
  if (soFar.length < 2) return 34;
  return IBAN_LENGTHS.get(soFar.slice(0, 2)) ?? 34;
}

function canonicalIban(value: string): string {
  let out = "";
  for (const char of value.toUpperCase()) {
    if (out.length >= ibanMax(out)) break;
    if (out.length < 2) {
      if (char >= "A" && char <= "Z") out += char;
      continue;
    }
    if (out.length < 4) {
      if (char >= "0" && char <= "9") out += char;
      continue;
    }
    const alnum = (char >= "A" && char <= "Z") || (char >= "0" && char <= "9");
    if (alnum) out += char;
  }
  return out;
}

export const ibanFormatter: FieldFormatter = maskedFormatter({
  canonicalize: canonicalIban,
  format: (iban) => groupEvery(iban, 4, " ", ibanMax(iban)),
  validate(iban) {
    if (iban.length === 0) return validInput;
    const max = ibanMax(iban);
    const known = iban.length >= 2 && IBAN_LENGTHS.has(iban.slice(0, 2));
    if (iban.length < max && (known || iban.length < 15)) return validInput;
    if (validIban(iban)) return validInput;
    return statusValidation("invalid", "The IBAN check digits don't match.");
  },
  inputAttributes: () => textAttributes("off", { capitals: "characters" }),
});

export const routingNumberFormatter: FieldFormatter = maskedFormatter({
  canonicalize: (value) => digitsOnly(value, 9),
  format: (digits) => groupEvery(digits, 3, " ", 9, digits.length < 9),
  validate(digits, context) {
    if (digits.length === 0 || digits.length < 9) return validInput;
    // The ABA check is the US scheme; a branch abroad has its own.
    const country = normalizeCountryCode(
      contextValue(context, "branchAddress.country", "country"),
    );
    if (abaValid(digits) || (country !== "" && country !== "US")) {
      return validInput;
    }
    return statusValidation(
      "invalid",
      "The routing number check digit doesn't match.",
    );
  },
  inputAttributes: () => numericAttributes("off"),
});

/**
 * Account numbers have no universal shape: some banks use letters, and a
 * BBAN runs to 30 characters. Group what is there; cut nothing.
 */
const ACCOUNT_MAX = 34;

export const accountNumberFormatter: FieldFormatter = maskedFormatter({
  canonicalize: (value) =>
    value
      .toUpperCase()
      .replaceAll(/[^0-9A-Z]/gu, "")
      .slice(0, ACCOUNT_MAX),
  format: (code) => groupEvery(code, 4, " ", ACCOUNT_MAX, code.length < 4),
  validate: () => validInput,
  inputAttributes: () => textAttributes("off", { capitals: "characters" }),
});

const PIN_MIN = 4;
const PIN_MAX = 12;

export const pinFormatter: FieldFormatter = maskedFormatter({
  canonicalize: (value) => digitsOnly(value, PIN_MAX),
  format: (digits) => digits,
  validate(digits) {
    if (digits.length === 0 || digits.length < PIN_MIN) return validInput;
    return validInput;
  },
  inputAttributes: () => numericAttributes("off", "done"),
});

const GAPS = [4, 6, 8];

function canonicalSwift(value: string): string {
  let out = "";
  for (const char of value.toUpperCase()) {
    if (out.length >= 11) break;
    const letter = char >= "A" && char <= "Z";
    const digit = char >= "0" && char <= "9";
    if (out.length < 6) {
      if (letter) out += char;
      continue;
    }
    if (letter || digit) out += char;
  }
  return out;
}

function formatSwift(value: string): string {
  let out = "";
  for (let index = 0; index < value.length; index += 1) {
    if (GAPS.includes(index)) out += " ";
    out += value.charAt(index);
  }
  const complete = value.length === 8 || value.length === 11;
  if (!complete && value.length < 11 && GAPS.includes(value.length)) {
    out += " ";
  }
  return out;
}

export const swiftFormatter: FieldFormatter = maskedFormatter({
  canonicalize: canonicalSwift,
  format: formatSwift,
  validate(value) {
    if (value.length === 0) return validInput;
    if (value.length < 8 || value.length === 9 || value.length === 10) {
      return validInput;
    }
    if (value.length === 8 || value.length === 11) return validInput;
    return statusValidation("invalid", "A SWIFT code is 8 or 11 characters.");
  },
  inputAttributes: () => textAttributes("off", { capitals: "characters" }),
});

function compact(value: string): string {
  return value.trim().replaceAll(/\s+/gu, "");
}

function evmBody(value: string): string {
  return value.replace(/^0x/iu, "").replaceAll(/[^0-9a-fA-F]/gu, "");
}

/** Hex after a `0x` prefix, or null when the remainder is not pure hex. */
function prefixedHex(body: string): string | null {
  if (!/^0x/iu.test(body)) return null;
  const rest = body.slice(2);
  if (!/^[0-9a-fA-F]*$/u.test(rest)) return null;
  return rest;
}

/**
 * EVM is 20 bytes. A `0x` prefix alone is not enough: a 32-byte key or hash
 * must not be sliced to 40 hex digits and accepted as an address.
 */
function looksLikeEvm(value: string): boolean {
  const body = compact(value);
  const hex = prefixedHex(body);
  if (hex !== null) return hex.length <= 40;
  if (/^0x/iu.test(body)) return evmBody(body).length <= 40;
  return /^[0-9a-fA-F]{40}$/u.test(body);
}

function canonicalAddress(value: string): string {
  const body = compact(value);
  if (looksLikeEvm(body)) {
    const hex = evmBody(body);
    if (hex.length === 0) return "0x";
    // Mixed case is an EIP-55 claim. A claim that holds is stored lowercase
    // and shown checksummed; one that does not (or is not finished) keeps
    // its case, so the save check rejects a typo instead of the display
    // silently writing a fresh checksum over it.
    const mixed = /[a-f]/u.test(hex) && /[A-F]/u.test(hex);
    const proven = hex.length === 40 && validEvmAddress(`0x${hex}`);
    return `0x${mixed && !proven ? hex : hex.toLowerCase()}`;
  }
  const bech32 = /^(?:bc1|tb1)/iu.test(body);
  const kept = body.replaceAll(/[^A-Za-z0-9]/gu, "").slice(0, 128);
  return bech32 ? kept.toLowerCase() : kept;
}

function formatAddress(canonical: string): string {
  if (/^0x[0-9a-f]{40}$/u.test(canonical)) return checksumEvmAddress(canonical);
  return canonical;
}

function validateAddress(value: string): FieldValidation {
  const body = compact(value);
  if (body.length === 0 || /^0x$/iu.test(body)) return validInput;
  const hex = prefixedHex(body);
  if (hex !== null && hex.length > 40) {
    return statusValidation(
      "invalid",
      "That address isn't a recognised shape.",
    );
  }
  if (looksLikeEvm(body)) {
    const digits = evmBody(body);
    if (digits.length < 40) return validInput;
    // Hex case is the typed case, so a wrong EIP-55 mix still fails.
    if (validEvmAddress(`0x${digits}`)) return validInput;
    return statusValidation("invalid", "The address checksum doesn't match.");
  }
  if (body.length < 26) return validInput;
  if (/^[A-Za-z0-9]{26,128}$/u.test(body)) return validInput;
  return statusValidation("invalid", "That address isn't a recognised shape.");
}

const evmMask = maskedFormatter({
  canonicalize: canonicalAddress,
  format: formatAddress,
  validate: () => validInput,
  inputAttributes: () => textAttributes("off"),
});

export const cryptoAddressFormatter: FieldFormatter = {
  canonicalize: evmMask.canonicalize,
  formatDisplay: evmMask.formatDisplay,
  applyEdit: evmMask.applyEdit,
  // The mask lowercases before its own check. Checksum uses the typed text.
  validate(value) {
    return validateAddress(value);
  },
  inputAttributes: evmMask.inputAttributes,
};
