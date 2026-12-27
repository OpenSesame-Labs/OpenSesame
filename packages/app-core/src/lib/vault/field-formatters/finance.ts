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
  codeAttributes,
  contextValue,
  digitsOnly,
  groupEvery,
  invalidInput,
  maskedFormatter,
  normalizeCountryCode,
  numericAttributes,
  textAttributes,
  validInput,
} from "./generic.js";
import type { FieldFormatter, FieldValidation } from "./index.js";

/** ISO 13616 lengths, and who uses each. Any other country may use 15–34. */
const IBAN_LENGTHS = new Map(
  `
15 NO
16 BE
18 DK FI FK FO GL NL SD
19 MK SI
20 AT BA EE KZ LT LU MN XK
21 CH HR LI LV
22 BG BH CR DE GB GE IE ME RS VA
23 AE GI IL IQ TL
24 AD CZ ES MD PK RO SA SE SK TN VG
25 LY PT ST
26 IS TR
27 BI DJ FR GR IT MC MR SM
28 AL AZ BY CY DO GT HN HU LB MA NI PL SV
29 BR EG PS QA UA
30 JO KW MU
31 MT SC
32 LC`
    .trim()
    .split("\n")
    .flatMap((row) => {
      const [length, ...countries] = row.split(" ");
      return countries.map((code) => [code, Number(length)] as const);
    }),
);

function ibanMax(soFar: string): number {
  if (soFar.length < 2) return 34;
  return IBAN_LENGTHS.get(soFar.slice(0, 2)) ?? 34;
}

function canonicalIban(value: string): string {
  let out = "";
  for (const char of value.toUpperCase()) {
    if (out.length >= ibanMax(out)) break;
    const wanted =
      out.length < 2 ? /[A-Z]/u : out.length < 4 ? /[0-9]/u : /[A-Z0-9]/u;
    if (wanted.test(char)) out += char;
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
    return invalidInput("The IBAN check digits don't match.");
  },
  inputAttributes: () => codeAttributes(),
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
    return invalidInput("The routing number check digit doesn't match.");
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
  inputAttributes: () => codeAttributes(),
});

export const pinFormatter: FieldFormatter = maskedFormatter({
  canonicalize: (value) => digitsOnly(value, 12),
  inputAttributes: () => numericAttributes("off", "done"),
});

/** Six letters, then letters or digits: 8 characters, or 11 with a branch. */
function canonicalSwift(value: string): string {
  let out = "";
  for (const char of value.toUpperCase()) {
    if ((out.length < 6 ? /[A-Z]/u : /[A-Z0-9]/u).test(char)) out += char;
  }
  return out.slice(0, 11);
}

function formatSwift(value: string): string {
  const shown = [
    value.slice(0, 4),
    value.slice(4, 6),
    value.slice(6, 8),
    value.slice(8),
  ]
    .filter(Boolean)
    .join(" ");
  return value.length === 4 || value.length === 6 ? `${shown} ` : shown;
}

export const swiftFormatter: FieldFormatter = maskedFormatter({
  canonicalize: canonicalSwift,
  format: formatSwift,
  inputAttributes: () => codeAttributes(),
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
    return invalidInput("That address isn't a recognised shape.");
  }
  if (looksLikeEvm(body)) {
    const digits = evmBody(body);
    if (digits.length < 40) return validInput;
    // Hex case is the typed case, so a wrong EIP-55 mix still fails.
    if (validEvmAddress(`0x${digits}`)) return validInput;
    return invalidInput("The address checksum doesn't match.");
  }
  if (body.length < 26) return validInput;
  if (/^[A-Za-z0-9]{26,128}$/u.test(body)) return validInput;
  return invalidInput("That address isn't a recognised shape.");
}

const evmMask = maskedFormatter({
  canonicalize: canonicalAddress,
  format: formatAddress,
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
