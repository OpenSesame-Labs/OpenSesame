/**
 * Payment-card fields. Digits are stored; grouping and the Luhn check come
 * from the vault-core card helpers.
 */

import {
  CARD_BRANDS,
  type CardBrand,
  cardBrandByName,
  cardChecksumValid,
  cardDigits,
  formatCardNumber,
} from "@opensesame/vault-core";
import {
  contextValue,
  maskedFormatter,
  numericAttributes,
  statusValidation,
  textAttributes,
  validInput,
} from "./generic.js";
import type { FieldFormatter, FieldFormatterContext } from "./index.js";

function brandFor(
  digits: string,
  context?: FieldFormatterContext,
): CardBrand | null {
  const named = cardBrandByName(contextValue(context, "brand"));
  if (named) return named;
  if (!digits) return null;
  return CARD_BRANDS.find((brand) => brand.matches(digits)) ?? null;
}

/** BIN wins while digits are present so a stale sibling brand cannot cap the PAN. */
function brandForNumberDigits(
  digits: string,
  context?: FieldFormatterContext,
): CardBrand | null {
  if (digits) {
    return CARD_BRANDS.find((b) => b.matches(digits)) ?? null;
  }
  return cardBrandByName(contextValue(context, "brand"));
}

function brandMax(brand: CardBrand | null): number {
  if (!brand) return 19;
  return Math.max(...brand.lengths);
}

function canonicalNumber(
  value: string,
  context?: FieldFormatterContext,
): string {
  const digits = cardDigits(value);
  return digits.slice(0, brandMax(brandForNumberDigits(digits, context)));
}

/**
 * Luhn runs only once the number has reached a length the brand issues and
 * the person is not still walking toward a longer one.
 *
 * Unknown schemes wait until 19. A published length below 16 is final only
 * when the next digit would leave the brand (Diners 14). Visa 13 and Maestro
 * 12–15 can still grow. From 16 up, a published length is a full number even
 * when 19 is also allowed.
 */
function checksumReady(length: number, brand: CardBrand | null): boolean {
  const max = brandMax(brand);
  if (length >= max) return true;
  if (brand === null) return false;
  if (!brand.lengths.includes(length)) return false;
  if (brand.lengths.some((size) => size > length) && length < 16) {
    return !brand.lengths.includes(length + 1) && length >= 14;
  }
  return true;
}

function formatNumber(digits: string, context?: FieldFormatterContext): string {
  const brand = brandForNumberDigits(digits, context);
  const formatted = formatCardNumber(digits, brand);
  const gaps = brand?.gaps ?? [4, 8, 12, 16];
  const max = brandMax(brand);
  const complete = brand
    ? brand.lengths.includes(digits.length)
    : digits.length >= max;
  if (
    !complete &&
    digits.length > 0 &&
    digits.length < max &&
    gaps.includes(digits.length)
  ) {
    return `${formatted} `;
  }
  return formatted;
}

export const cardNumberFormatter: FieldFormatter = maskedFormatter({
  canonicalize: canonicalNumber,
  format: formatNumber,
  validate(digits, context) {
    if (digits.length === 0) return validInput;
    const brand = brandForNumberDigits(digits, context);
    const max = brandMax(brand);
    if (digits.length > max) {
      return statusValidation("invalid", "That card number is too long.");
    }
    if (!checksumReady(digits.length, brand)) return validInput;
    if (!cardChecksumValid(digits)) {
      return statusValidation(
        "invalid",
        "The card number doesn't match its check digit.",
      );
    }
    return validInput;
  },
  inputAttributes: () => numericAttributes("cc-number"),
});

function canonicalMonth(value: string): string {
  return value.replaceAll(/\D/gu, "").slice(0, 2);
}

export const cardExpMonthFormatter: FieldFormatter = maskedFormatter({
  canonicalize: canonicalMonth,
  format: (digits) => digits,
  validate(digits) {
    if (digits.length < 2) return validInput;
    const month = Number(digits);
    if (month >= 1 && month <= 12) return validInput;
    return statusValidation("invalid", "Enter a month from 01 to 12.");
  },
  inputAttributes: () => numericAttributes("cc-exp-month"),
});

export const cardExpYearFormatter: FieldFormatter = maskedFormatter({
  canonicalize: (value) => value.replaceAll(/\D/gu, "").slice(0, 4),
  format: (digits) => digits,
  validate(digits) {
    if (digits.length === 0 || digits.length === 1 || digits.length === 3) {
      return validInput;
    }
    if (digits.length === 2) return validInput;
    const year = Number(digits);
    if (year >= 1900 && year <= 2199) return validInput;
    return statusValidation("invalid", "Enter the expiry year.");
  },
  inputAttributes: () => numericAttributes("cc-exp-year"),
});

function codeLength(context?: FieldFormatterContext): number | null {
  const brand = brandFor(cardDigits(contextValue(context, "number")), context);
  return brand?.securityCodeLength ?? null;
}

export const cardCodeFormatter: FieldFormatter = maskedFormatter({
  canonicalize(value, context) {
    const max = codeLength(context) ?? 4;
    return value.replaceAll(/\D/gu, "").slice(0, max);
  },
  format: (digits) => digits,
  validate(digits, context) {
    if (digits.length === 0) return validInput;
    const expected = codeLength(context);
    if (expected !== null && digits.length > expected) {
      return statusValidation("invalid", "Check the security code length.");
    }
    return validInput;
  },
  inputAttributes: () => numericAttributes("cc-csc", "done"),
});

/**
 * `MM/YY` when the month is set and the year is exactly two or four digits.
 * One- and three-digit years stay blank so a partial year is not shown as a
 * finished date. The fields themselves stay separate; this is only the
 * combined reading.
 */
export function formatCardExpiry(month: string, year: string): string {
  const mmDigits = month.replaceAll(/\D/gu, "").slice(0, 2);
  const yyDigits = year.replaceAll(/\D/gu, "").slice(0, 4);
  if (!mmDigits || (yyDigits.length !== 2 && yyDigits.length !== 4)) return "";
  const monthNumber = Number(mmDigits);
  if (monthNumber < 1 || monthNumber > 12) return "";
  const mm = String(monthNumber).padStart(2, "0");
  const yy = yyDigits.length === 4 ? yyDigits.slice(-2) : yyDigits;
  return `${mm}/${yy}`;
}

const GROUPS = [8, 4, 4, 4, 12] as const;
const BOUNDARIES = new Set([8, 12, 16, 20]);

function canonicalUuid(value: string): string {
  const stripped = value
    .trim()
    .replace(/^urn:uuid:/iu, "")
    .replaceAll(/[{}]/gu, "");
  return stripped
    .toLowerCase()
    .replaceAll(/[^0-9a-f]/gu, "")
    .slice(0, 32);
}

function formatUuid(hex: string): string {
  const parts: string[] = [];
  let index = 0;
  for (const size of GROUPS) {
    if (index >= hex.length) break;
    parts.push(hex.slice(index, index + size));
    index += size;
  }
  const joined = parts.join("-");
  if (BOUNDARIES.has(hex.length)) return `${joined}-`;
  return joined;
}

function uuidOk(hex: string): boolean {
  if (hex.length !== 32) return false;
  const version = hex.charAt(12);
  const variant = hex.charAt(16);
  return (
    version >= "1" &&
    version <= "5" &&
    (variant === "8" || variant === "9" || variant === "a" || variant === "b")
  );
}

export const licenseKeyFormatter: FieldFormatter = maskedFormatter({
  canonicalize: canonicalUuid,
  format: formatUuid,
  validate(hex) {
    if (hex.length === 0 || hex.length < 32) return validInput;
    if (uuidOk(hex)) return validInput;
    return statusValidation("invalid", "Enter a UUID licence key.");
  },
  inputAttributes: () => textAttributes("off"),
});
