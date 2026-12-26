/**
 * Postal codes for the address record, chosen by the country typed beside
 * them. US, Canada, the UK, and the Netherlands have a shape; anything else
 * stays uppercase.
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
  FieldInputAttributes,
  FieldValidation,
} from "./index.js";

const UK_FULL = /^(?:GIR0AA|[A-Z]{1,2}\d[A-Z\d]?\d[A-Z]{2})$/u;
/** Prefixes of A99AA / AA99AA, where the extra outward character is absent. */
const UK_PARTIAL_A = /^[A-Z]{1,2}\d(?:\d(?:[A-Z](?:[A-Z])?)?)?$/u;
/**
 * Prefixes of A9A9AA / A999AA / AA9A9AA / AA999AA. Kept apart from
 * `UK_PARTIAL_A` so A99A (a prefix of A99AA) is not read as a broken A9A form.
 */
const UK_PARTIAL_B = /^[A-Z]{1,2}\d(?:[A-Z\d](?:\d(?:[A-Z](?:[A-Z])?)?)?)?$/u;
const CA_FULL = /^[A-Z]\d[A-Z]\d[A-Z]\d$/u;
const CA_PARTIAL = /^[A-Z](?:\d(?:[A-Z](?:\d(?:[A-Z]?)?)?)?)?$/u;
const NL_FULL = /^\d{4}[A-Z]{2}$/u;
const NL_PARTIAL = /^(?:\d{1,4}|\d{4}[A-Z]{0,2})$/u;

function ukPartialOk(canonical: string): boolean {
  if (canonical.length === 0) return true;
  if (canonical.length > 6) return false;
  if (canonical.startsWith("GIR")) return "GIR0AA".startsWith(canonical);
  if (!/\d/u.test(canonical)) return canonical.length <= 2;
  return UK_PARTIAL_A.test(canonical) || UK_PARTIAL_B.test(canonical);
}

function explicitCountry(context: FieldFormatterContext | undefined): string {
  return normalizeCountryCode(
    contextValue(
      context,
      "country",
      "postal.country",
      "address.country",
      "branchAddress.country",
    ),
  );
}

/** The country to group by: the address's own, else a guess from the shape. */
function addressCountry(
  context: FieldFormatterContext | undefined,
  hint: string,
): string {
  const explicit = explicitCountry(context);
  if (
    explicit === "US" ||
    explicit === "CA" ||
    explicit === "GB" ||
    explicit === "NL"
  ) {
    return explicit;
  }
  if (explicit) return explicit;
  if (/^\d+$/u.test(hint)) return "US";
  // A full UK postcode wins before the Canadian A9A shape. `W1A 0AX` matches
  // `/^[A-Z]\d[A-Z]/` and must not be classified as Canada when the country
  // was not set. Ambiguous partials stay on the UK side; a finished Canadian
  // code (`K1A0B1`) still matches `CA_FULL`.
  if (UK_FULL.test(hint)) return "GB";
  if (CA_FULL.test(hint)) return "CA";
  if (/^\d{4}[A-Z]/u.test(hint)) return "NL";
  if (/^[A-Z]/u.test(hint)) return "GB";
  return "";
}

function canonicalPostal(
  value: string,
  context?: FieldFormatterContext,
): string {
  const rough = value.toUpperCase().replaceAll(/[^A-Z0-9]/gu, "");
  // Only the address's own country may cut a code; a guess only groups it.
  const country = explicitCountry(context);
  if (country === "US") return digitsOnly(value, 9);
  if (country === "CA") return rough.slice(0, 6);
  if (country === "NL") return rough.slice(0, 6);
  if (country === "GB") return rough.slice(0, 7);
  return rough.slice(0, 12);
}

function formatPostal(
  canonical: string,
  context?: FieldFormatterContext,
): string {
  const country = addressCountry(context, canonical);
  if (country === "US") {
    if (canonical.length <= 5) return canonical;
    return `${canonical.slice(0, 5)}-${canonical.slice(5)}`;
  }
  if (country === "CA") {
    if (canonical.length < 3) return canonical;
    if (canonical.length === 3) return `${canonical} `;
    return `${canonical.slice(0, 3)} ${canonical.slice(3)}`;
  }
  if (country === "NL") {
    if (canonical.length < 4) return canonical;
    if (canonical.length === 4) return `${canonical} `;
    return `${canonical.slice(0, 4)} ${canonical.slice(4)}`;
  }
  if (country === "GB" && UK_FULL.test(canonical)) {
    return `${canonical.slice(0, -3)} ${canonical.slice(-3)}`;
  }
  return canonical;
}

function patternOk(
  canonical: string,
  max: number,
  full: RegExp,
  partial: RegExp,
  message: string,
): FieldValidation {
  if (full.test(canonical)) return validInput;
  if (canonical.length < max && partial.test(canonical)) return validInput;
  return statusValidation("invalid", message);
}

function validateUs(canonical: string): FieldValidation {
  if (canonical.length <= 9) return validInput;
  return statusValidation("invalid", "Enter a ZIP code.");
}

function validatePostal(
  canonical: string,
  context?: FieldFormatterContext,
): FieldValidation {
  if (canonical.length === 0) return validInput;
  // A guessed country only groups the code; only the address's own country
  // can reject it (`D02 X285` is Irish, not a bad UK postcode).
  const country = explicitCountry(context);
  if (country === "US") return validateUs(canonical);
  if (country === "CA") {
    return patternOk(
      canonical,
      6,
      CA_FULL,
      CA_PARTIAL,
      "Enter a Canadian postal code.",
    );
  }
  if (country === "NL") {
    return patternOk(
      canonical,
      6,
      NL_FULL,
      NL_PARTIAL,
      "Enter a Dutch postal code.",
    );
  }
  if (country === "GB") {
    if (UK_FULL.test(canonical)) return validInput;
    if (canonical.length < 7 && ukPartialOk(canonical)) return validInput;
    return statusValidation("invalid", "Enter a UK postcode.");
  }
  return validInput;
}

function postalAttributes(
  context?: FieldFormatterContext,
): FieldInputAttributes {
  const country = addressCountry(context, "");
  if (country === "US") {
    return {
      inputMode: "numeric",
      autoCapitalize: "off",
      autoComplete: "postal-code",
      enterKeyHint: "next",
    };
  }
  return textAttributes("postal-code", { capitals: "characters" });
}

export const postalCodeFormatter: FieldFormatter = maskedFormatter({
  canonicalize: canonicalPostal,
  format: formatPostal,
  validate: validatePostal,
  inputAttributes: postalAttributes,
});

export const countryFormatter: FieldFormatter = maskedFormatter({
  canonicalize: (value) => normalizeCountryCode(value),
  format: (canonical) => canonical,
  validate(canonical) {
    if (canonical.length === 0 || canonical.length === 1) return validInput;
    if (canonical.length === 2 || canonical.length === 3) return validInput;
    return statusValidation("invalid", "Use a two-letter country code.");
  },
  inputAttributes: () => textAttributes("country", { capitals: "characters" }),
});
