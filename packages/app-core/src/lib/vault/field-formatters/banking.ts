/**
 * Bank-account fields. IBAN and ABA checksums are the vault-core ones;
 * this module only groups what the person sees.
 */
import { abaValid, validIban } from "@opensesame/vault-core";
import {
  digitsOnly,
  groupEvery,
  maskedFormatter,
  numericAttributes,
  statusValidation,
  textAttributes,
  validInput,
} from "./generic.js";
import type { FieldFormatter } from "./types.js";

/** ISO 13616 lengths. Unknown countries fall back to the 15–34 range. */
const IBAN_LENGTHS: Readonly<Record<string, number>> = {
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
};

function ibanMax(soFar: string): number {
  if (soFar.length < 2) return 34;
  return IBAN_LENGTHS[soFar.slice(0, 2)] ?? 34;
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
    const known = iban.length >= 2 && iban.slice(0, 2) in IBAN_LENGTHS;
    if (iban.length < max && (known || iban.length < 15)) return validInput;
    if (validIban(iban)) return validInput;
    return statusValidation("invalid", "The IBAN check digits don't match.");
  },
  inputAttributes: () => textAttributes("off", { capitals: "characters" }),
});

export const routingNumberFormatter: FieldFormatter = maskedFormatter({
  canonicalize: (value) => digitsOnly(value, 9),
  format: (digits) => groupEvery(digits, 3, " ", 9, digits.length < 9),
  validate(digits) {
    if (digits.length === 0 || digits.length < 9) return validInput;
    if (abaValid(digits)) return validInput;
    return statusValidation(
      "invalid",
      "The routing number check digit doesn't match.",
    );
  },
  inputAttributes: () => numericAttributes("off"),
});

const ACCOUNT_MIN = 4;
const ACCOUNT_MAX = 17;

export const accountNumberFormatter: FieldFormatter = maskedFormatter({
  canonicalize: (value) => digitsOnly(value, ACCOUNT_MAX),
  format: (digits) =>
    groupEvery(digits, 4, " ", ACCOUNT_MAX, digits.length < ACCOUNT_MIN),
  validate(digits) {
    // No universal account-number checksum. Under four digits is still typing.
    if (digits.length > 0 && digits.length < ACCOUNT_MIN) return validInput;
    return validInput;
  },
  inputAttributes: () => numericAttributes("off"),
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
