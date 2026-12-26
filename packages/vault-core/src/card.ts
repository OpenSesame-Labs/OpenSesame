/**
 * Payment-card helpers shared by the vault editor and item detail.
 *
 * A number is never trusted because it starts with a scheme prefix: the
 * checksum must pass, and the length must be one the scheme issues. Only then
 * is a brand inferred. An unrecognised number keeps whatever brand a person
 * typed by hand.
 *
 * IBAN (ISO 13616) and US ABA routing-number checksums, and the EIP-55
 * checksum for an Ethereum address, live here too: item-format parsers and
 * the field editors share them. A manifest still cannot name an algorithm
 * (ADR 0087); these stay platform code.
 */
import { keccak_256 } from "@noble/hashes/sha3.js";

export type CardBrand = Readonly<{
  id: string;
  name: string;
  lengths: readonly number[];
  /** Indexes where a space belongs, before the digit at that index. */
  gaps: readonly number[];
  /** Digits in the security code. */
  securityCodeLength: number;
  matches: (digits: string) => boolean;
}>;

export const CARD_BRANDS: readonly CardBrand[] = [
  {
    id: "visa",
    name: "Visa",
    lengths: [13, 16, 19],
    gaps: [4, 8, 12, 16],
    securityCodeLength: 3,
    matches: (digits) => /^4/.test(digits),
  },
  {
    id: "mastercard",
    name: "Mastercard",
    lengths: [16],
    gaps: [4, 8, 12],
    securityCodeLength: 3,
    // 51–55, and 2221–2720.
    matches: (digits) =>
      /^5[1-5]/.test(digits) ||
      /^2(?:2(?:2[1-9]|[3-9]\d)|[3-6]\d{2}|7(?:[01]\d|20))/.test(digits),
  },
  {
    id: "amex",
    name: "American Express",
    lengths: [15],
    gaps: [4, 10],
    securityCodeLength: 4,
    matches: (digits) => /^3[47]/.test(digits),
  },
  {
    id: "discover",
    name: "Discover",
    lengths: [16, 17, 18, 19],
    gaps: [4, 8, 12, 16],
    securityCodeLength: 3,
    matches: (digits) =>
      /^(?:6011|65|64[4-9]|622(?:12[6-9]|1[3-9]\d|[2-8]\d{2}|9[01]\d|92[0-5]))/.test(
        digits,
      ),
  },
  {
    id: "diners",
    name: "Diners Club",
    lengths: [14, 16, 19],
    gaps: [4, 8, 12, 16],
    securityCodeLength: 3,
    matches: (digits) => /^3(?:0[0-5]|[68])/.test(digits),
  },
  {
    id: "jcb",
    name: "JCB",
    lengths: [16, 17, 18, 19],
    gaps: [4, 8, 12, 16],
    securityCodeLength: 3,
    matches: (digits) => /^35(?:2[89]|[3-8]\d)/.test(digits),
  },
  {
    id: "unionpay",
    name: "UnionPay",
    lengths: [16, 17, 18, 19],
    gaps: [4, 8, 12, 16],
    securityCodeLength: 3,
    matches: (digits) => /^62/.test(digits),
  },
  {
    id: "maestro",
    name: "Maestro",
    lengths: [12, 13, 14, 15, 16, 17, 18, 19],
    gaps: [4, 8, 12, 16],
    securityCodeLength: 3,
    matches: (digits) =>
      /^(?:5018|5020|5038|56|57|58|6304|6759|676[1-3])/.test(digits),
  },
];

/** Digits only, capped at the longest number a scheme issues. */
export function cardDigits(value: string): string {
  return value.replace(/\D/g, "").slice(0, 19);
}

/** Luhn checksum over every digit in the number. */
export function cardChecksumValid(value: string): boolean {
  const digits = cardDigits(value);
  if (digits.length < 2) return false;
  let sum = 0;
  let double = false;
  for (let index = digits.length - 1; index >= 0; index -= 1) {
    let digit = Number(digits[index]);
    if (double) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
    double = !double;
  }
  return sum % 10 === 0;
}

/**
 * The brand a complete, checksum-valid number belongs to, or null when a
 * person must name it. A prefix alone is not enough.
 */
export function detectCardBrand(value: string): CardBrand | null {
  const digits = cardDigits(value);
  if (!cardChecksumValid(digits)) return null;
  return (
    CARD_BRANDS.find(
      (brand) => brand.lengths.includes(digits.length) && brand.matches(digits),
    ) ?? null
  );
}

/** A saved brand name or id, for choosing the number's grouping. */
export function cardBrandByName(value: string): CardBrand | null {
  const named = value.trim().toLowerCase();
  if (!named) return null;
  return (
    CARD_BRANDS.find(
      (brand) => brand.id === named || brand.name.toLowerCase() === named,
    ) ?? null
  );
}

/**
 * Group a number for reading and typing. The stored value stays digits; this
 * is only the presentation. A known brand chooses its own gaps (Amex 4-6-5),
 * otherwise groups of four.
 */
export function formatCardNumber(
  value: string,
  brand?: CardBrand | string | null,
): string {
  const digits = cardDigits(value);
  const known =
    brand === undefined || brand === null
      ? null
      : brand instanceof Object
        ? brand
        : cardBrandByName(brand);
  const gaps = known?.gaps ?? [4, 8, 12, 16];
  let formatted = "";
  for (let index = 0; index < digits.length; index += 1) {
    if (index > 0 && gaps.includes(index)) formatted += " ";
    formatted += digits[index];
  }
  return formatted;
}

const ABA_WEIGHTS = [3, 7, 1, 3, 7, 1, 3, 7] as const;

/** ISO 7064 mod-97-10 remainder. `value` is the rearranged IBAN body. */
export function ibanMod97(value: string): number {
  let remainder = 0;
  for (const char of value) {
    if (char >= "0" && char <= "9") {
      remainder = (remainder * 10 + Number(char)) % 97;
      continue;
    }
    const code = char.charCodeAt(0) - 55;
    remainder = (remainder * 100 + code) % 97;
  }
  return remainder;
}

/** Two check digits that make `country` + digits + `bban` pass mod-97. */
export function ibanCheckDigits(country: string, bban: string): string {
  const check = 98 - ibanMod97(`${bban}${country}00`);
  return String(check).padStart(2, "0");
}

/**
 * Compact uppercase IBAN whose rearranged mod-97 remainder is 1.
 * Callers strip spaces and uppercase first; this does not.
 */
export function validIban(value: string): boolean {
  return (
    /^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/u.test(value) &&
    ibanMod97(`${value.slice(4)}${value.slice(0, 4)}`) === 1
  );
}

/**
 * Check digit for the first eight digits of an ABA routing number.
 * The weights are 3, 7, 1, 3, 7, 1, 3, 7.
 */
export function abaCheckDigit(prefix: string): number {
  let sum = 0;
  for (let index = 0; index < ABA_WEIGHTS.length; index += 1) {
    sum += (ABA_WEIGHTS[index] ?? 0) * Number(prefix.charAt(index));
  }
  return (10 - (sum % 10)) % 10;
}

/** Nine digits whose last digit is the ABA check digit. */
export function abaValid(value: string): boolean {
  if (!/^\d{9}$/u.test(value)) return false;
  return abaCheckDigit(value.slice(0, 8)) === Number(value.charAt(8));
}

/**
 * EIP-55 checksum for an Ethereum address. Item formats and the wallet
 * field editor share one implementation.
 */
function hex(bytes: Uint8Array): string {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Mixed-case EIP-55 form. Accepts a 40-digit body or a `0x` address. */
export function checksumEvmAddress(value: string): string {
  const body = value.replace(/^0x/iu, "").toLowerCase();
  const hash = hex(keccak_256(new TextEncoder().encode(body)));
  let out = "0x";
  for (let index = 0; index < body.length; index += 1) {
    const char = body.charAt(index);
    const nibble = Number.parseInt(hash.charAt(index), 16);
    out += /[a-f]/u.test(char) && nibble >= 8 ? char.toUpperCase() : char;
  }
  return out;
}

/**
 * `0x` and 40 hex digits. All-lower and all-upper are accepted; mixed case
 * must equal the EIP-55 checksum.
 */
export function validEvmAddress(value: string): boolean {
  if (!/^0x[0-9a-fA-F]{40}$/u.test(value)) return false;
  const body = value.slice(2);
  if (body === body.toLowerCase() || body === body.toUpperCase()) return true;
  return checksumEvmAddress(body) === value;
}
