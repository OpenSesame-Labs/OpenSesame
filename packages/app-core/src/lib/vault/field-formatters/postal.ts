/**
 * Postal codes for the address record, chosen by the country typed beside
 * them. US, Canada, the UK, and the Netherlands have a shape; anything else
 * stays uppercase.
 */
import {
  codeAttributes,
  contextValue,
  digitsOnly,
  invalidInput,
  maskedFormatter,
  normalizeCountryCode,
  numericAttributes,
  validInput,
} from "./generic.js";
import type {
  FieldFormatter,
  FieldFormatterContext,
  FieldInputAttributes,
  FieldValidation,
} from "./index.js";
import { numberPattern } from "./number-pattern.js";

const UK_FULL = /^(?:GIR0AA|[A-Z]{1,2}\d[A-Z\d]?\d[A-Z]{2})$/u;
/** Prefixes of A99AA / AA99AA, where the extra outward character is absent. */
const UK_PARTIAL_A = /^[A-Z]{1,2}\d(?:\d(?:[A-Z](?:[A-Z])?)?)?$/u;
/**
 * Prefixes of A9A9AA / A999AA / AA9A9AA / AA999AA. Kept apart from
 * `UK_PARTIAL_A` so A99A (a prefix of A99AA) is not read as a broken A9A form.
 */
const UK_PARTIAL_B = /^[A-Z]{1,2}\d(?:[A-Z\d](?:\d(?:[A-Z](?:[A-Z])?)?)?)?$/u;
const CA_FULL = /^[A-Z]\d[A-Z]\d[A-Z]\d$/u;

/** Six characters with one gap, and what to say when they don't fit. */
const GAPPED = new Map([
  [
    "CA",
    {
      gap: 3,
      number: numberPattern("LDLDLD"),
      message: "Enter a Canadian postal code.",
    },
  ],
  [
    "NL",
    {
      gap: 4,
      number: numberPattern("D4L2"),
      message: "Enter a Dutch postal code.",
    },
  ],
]);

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
  if (GAPPED.has(country)) return rough.slice(0, 6);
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
  const gap = GAPPED.get(country)?.gap;
  if (gap !== undefined && canonical.length >= gap) {
    return `${canonical.slice(0, gap)} ${canonical.slice(gap)}`;
  }
  if (country === "GB" && UK_FULL.test(canonical)) {
    return `${canonical.slice(0, -3)} ${canonical.slice(-3)}`;
  }
  return canonical;
}

function validatePostal(
  canonical: string,
  context?: FieldFormatterContext,
): FieldValidation {
  if (canonical.length === 0) return validInput;
  // A guessed country only groups the code; only the address's own country
  // can reject it (`D02 X285` is Irish, not a bad UK postcode).
  const country = explicitCountry(context);
  const gapped = GAPPED.get(country);
  if (gapped && !gapped.number.fits(canonical)) {
    return invalidInput(gapped.message);
  }
  if (country === "GB") {
    if (UK_FULL.test(canonical)) return validInput;
    if (canonical.length < 7 && ukPartialOk(canonical)) return validInput;
    return invalidInput("Enter a UK postcode.");
  }
  return validInput;
}

function postalAttributes(
  context?: FieldFormatterContext,
): FieldInputAttributes {
  const country = addressCountry(context, "");
  if (country === "US") return numericAttributes("postal-code");
  return codeAttributes("postal-code");
}

export const postalCodeFormatter: FieldFormatter = maskedFormatter({
  canonicalize: canonicalPostal,
  format: formatPostal,
  validate: validatePostal,
  inputAttributes: postalAttributes,
});

export const countryFormatter: FieldFormatter = maskedFormatter({
  canonicalize: (value) => normalizeCountryCode(value),
  validate(canonical) {
    if (canonical.length <= 3) return validInput;
    return invalidInput("Use a two-letter country code.");
  },
  inputAttributes: () => codeAttributes("country"),
});
