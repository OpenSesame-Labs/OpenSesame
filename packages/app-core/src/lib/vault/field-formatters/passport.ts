/**
 * Passport and identity-document numbers. Country patterns where a shape is
 * published; otherwise uppercase letters and digits. A US identity number
 * that is all digits is a Social Security number or an ITIN.
 */
import {
  contextValue,
  digitsOnly,
  maskedFormatter,
  normalizeCountryCode,
  statusValidation,
  textAttributes,
  validInput,
} from "./generic.js";
import type {
  FieldFormatter,
  FieldFormatterContext,
  FieldValidation,
} from "./types.js";

type DocRule = {
  readonly country: string;
  readonly max: number;
  readonly full: RegExp;
  readonly partial: RegExp;
};

function doc(
  country: string,
  max: number,
  full: string,
  partial: string,
): DocRule {
  return {
    country,
    max,
    full: new RegExp(`^(?:${full})$`, "u"),
    partial: new RegExp(`^(?:${partial})$`, "u"),
  };
}

const PASSPORT_RULES: readonly DocRule[] = [
  doc("US", 9, "\\d{9}|[A-Z]\\d{8}", "\\d{1,8}|[A-Z]\\d{0,7}"),
  doc("GB", 9, "\\d{9}", "\\d{1,8}"),
  doc("CA", 8, "[A-Z]{2}\\d{6}", "[A-Z]{1,2}|[A-Z]{2}\\d{0,5}"),
  doc("AU", 8, "[A-Z]\\d{7}", "[A-Z]\\d{0,6}"),
  doc(
    "FR",
    9,
    "\\d{2}[A-Z]{2}\\d{5}",
    "\\d{0,2}|\\d{2}[A-Z]{0,2}|\\d{2}[A-Z]{2}\\d{0,4}",
  ),
  doc("DE", 9, "[A-Z0-9]{9}", "[A-Z0-9]{1,8}"),
  doc("NL", 9, "[A-Z0-9]{9}", "[A-Z0-9]{1,8}"),
  doc("JP", 9, "[A-Z]{2}\\d{7}", "[A-Z]{1,2}|[A-Z]{2}\\d{0,6}"),
  doc("IE", 9, "[A-Z0-9]{7,9}", "[A-Z0-9]{1,6}"),
];

const PASSPORT_BY_COUNTRY = new Map(
  PASSPORT_RULES.map((rule) => [rule.country, rule]),
);

const PASSPORT_FALLBACK_MAX = 9;
const PASSPORT_FALLBACK_FULL = /^[A-Z0-9]{6,9}$/u;
const PASSPORT_FALLBACK_PARTIAL = /^[A-Z0-9]{1,5}$/u;

function passportRule(context?: FieldFormatterContext): DocRule | null {
  const country = normalizeCountryCode(contextValue(context, "issuingCountry"));
  if (!country) return null;
  return PASSPORT_BY_COUNTRY.get(country) ?? null;
}

function canonicalPassport(
  value: string,
  context?: FieldFormatterContext,
): string {
  const rule = passportRule(context);
  const max = rule?.max ?? PASSPORT_FALLBACK_MAX;
  return value
    .toUpperCase()
    .replaceAll(/[^A-Z0-9]/gu, "")
    .slice(0, max);
}

function validatePassport(
  value: string,
  context?: FieldFormatterContext,
): FieldValidation {
  if (value.length === 0) return validInput;
  const rule = passportRule(context);
  if (rule) {
    if (rule.full.test(value)) return validInput;
    if (value.length < rule.max && rule.partial.test(value)) return validInput;
    return statusValidation(
      "invalid",
      "That passport number doesn't match the issuing country.",
    );
  }
  if (
    PASSPORT_FALLBACK_FULL.test(value) ||
    PASSPORT_FALLBACK_PARTIAL.test(value)
  ) {
    return validInput;
  }
  return statusValidation("invalid", "Use letters and digits.");
}

export const passportNumberFormatter: FieldFormatter = maskedFormatter({
  canonicalize: canonicalPassport,
  format: (canonical) => canonical,
  validate: validatePassport,
  inputAttributes: () => textAttributes("off", { capitals: "characters" }),
});

function documentKind(context?: FieldFormatterContext): string {
  return contextValue(context, "documentKind").toLowerCase();
}

function ssnMode(value: string, context?: FieldFormatterContext): boolean {
  const kind = documentKind(context);
  if (/ssn|social security|itin|taxpayer/u.test(kind)) return true;
  if (normalizeCountryCode(contextValue(context, "issuingCountry")) !== "US") {
    return false;
  }
  const compact = value.replaceAll(/[\s-]/gu, "");
  return compact.length > 0 && /^\d+$/u.test(compact);
}

function formatSsn(digits: string): string {
  if (digits.length < 3) return digits;
  if (digits.length === 3) return `${digits}-`;
  if (digits.length < 5) return `${digits.slice(0, 3)}-${digits.slice(3)}`;
  if (digits.length === 5) return `${digits.slice(0, 3)}-${digits.slice(3)}-`;
  return `${digits.slice(0, 3)}-${digits.slice(3, 5)}-${digits.slice(5)}`;
}

function itinGroup(group: number): boolean {
  return (
    (group >= 50 && group <= 65) ||
    (group >= 70 && group <= 88) ||
    (group >= 90 && group <= 92) ||
    (group >= 94 && group <= 99)
  );
}

function validateSsn(digits: string, kind: string): FieldValidation {
  if (digits.length === 0 || digits.length < 9) return validInput;
  const area = Number(digits.slice(0, 3));
  const group = Number(digits.slice(3, 5));
  const serial = Number(digits.slice(5));
  if (group === 0 || serial === 0) {
    return statusValidation("invalid", "This number isn't valid.");
  }
  const wantsItin = /itin|taxpayer/u.test(kind);
  const wantsSsn = /ssn|social/u.test(kind);
  if (wantsItin || (!wantsSsn && area >= 900)) {
    if (area >= 900 && itinGroup(group)) return validInput;
    return statusValidation("invalid", "This ITIN isn't valid.");
  }
  if (area === 0 || area === 666 || area >= 900) {
    return statusValidation(
      "invalid",
      "This Social Security number isn't valid.",
    );
  }
  return validInput;
}

const IDENTITY_MAX = 20;

function canonicalIdentity(
  value: string,
  context?: FieldFormatterContext,
): string {
  if (ssnMode(value, context)) return digitsOnly(value, 9);
  return value
    .toUpperCase()
    .replaceAll(/[^A-Z0-9]/gu, "")
    .slice(0, IDENTITY_MAX);
}

export const identityDocumentNumberFormatter: FieldFormatter = maskedFormatter({
  canonicalize: canonicalIdentity,
  format(canonical, context) {
    const kind = documentKind(context);
    const country = normalizeCountryCode(
      contextValue(context, "issuingCountry"),
    );
    const ssn =
      /ssn|social security|itin|taxpayer/u.test(kind) ||
      (country === "US" && /^\d+$/u.test(canonical));
    return ssn ? formatSsn(canonical) : canonical;
  },
  validate(canonical, context) {
    const kind = documentKind(context);
    const country = normalizeCountryCode(
      contextValue(context, "issuingCountry"),
    );
    const ssn =
      /ssn|social security|itin|taxpayer/u.test(kind) ||
      (country === "US" && /^\d*$/u.test(canonical));
    if (ssn) return validateSsn(canonical, kind);
    if (canonical.length === 0 || canonical.length < 4) return validInput;
    return validInput;
  },
  inputAttributes: () => textAttributes("off", { capitals: "characters" }),
});
