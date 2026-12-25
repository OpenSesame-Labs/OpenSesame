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
  validInput,
} from "./generic.js";
import type { FieldFormatter, FieldFormatterContext } from "./types.js";

function brandFor(
  digits: string,
  context?: FieldFormatterContext,
): CardBrand | null {
  const named = cardBrandByName(contextValue(context, "brand"));
  if (named) return named;
  if (!digits) return null;
  return CARD_BRANDS.find((brand) => brand.matches(digits)) ?? null;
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
  return digits.slice(0, brandMax(brandFor(digits, context)));
}

function formatNumber(digits: string, context?: FieldFormatterContext): string {
  const brand = brandFor(digits, context);
  const formatted = formatCardNumber(digits, brand);
  const gaps = brand?.gaps ?? [4, 8, 12, 16];
  const complete = brand
    ? brand.lengths.includes(digits.length)
    : digits.length >= 12 && cardChecksumValid(digits);
  const max = brandMax(brand);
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
    const brand = brandFor(digits, context);
    const max = brandMax(brand);
    if (digits.length > max) {
      return statusValidation("invalid", "That card number is too long.");
    }
    const published = brand
      ? brand.lengths.includes(digits.length)
      : digits.length >= 12;
    if (!published && digits.length < max) return validInput;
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
 * `MM/YY` when both the month and the year fields have something to show.
 * The fields themselves stay separate; this is only the combined reading.
 */
export function formatCardExpiry(month: string, year: string): string {
  const mmDigits = month.replaceAll(/\D/gu, "").slice(0, 2);
  const yyDigits = year.replaceAll(/\D/gu, "").slice(0, 4);
  if (!mmDigits || !yyDigits) return "";
  const monthNumber = Number(mmDigits);
  if (monthNumber < 1 || monthNumber > 12) return "";
  const mm = String(monthNumber).padStart(2, "0");
  const yy = (yyDigits.length >= 2 ? yyDigits.slice(-2) : yyDigits).padStart(
    2,
    "0",
  );
  return `${mm}/${yy}`;
}
