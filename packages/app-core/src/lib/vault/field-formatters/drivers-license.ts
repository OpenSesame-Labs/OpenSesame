/**
 * Driving-licence numbers. US states use the shapes publishers document;
 * every other country keeps uppercase letters and digits. Field order on the
 * item is a later chunk — the patterns live here.
 */
import {
  contextValue,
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

export type UsDriverLicenseRule = {
  readonly code: string;
  readonly name: string;
  readonly max: number;
  readonly full: RegExp;
  readonly partial: RegExp;
};

function state(
  code: string,
  name: string,
  max: number,
  full: string,
  partial: string,
): UsDriverLicenseRule {
  return {
    code,
    name,
    max,
    full: new RegExp(`^(?:${full})$`, "u"),
    partial: new RegExp(`^(?:${partial})$`, "u"),
  };
}

/** Shapes a US jurisdiction documents for the number it prints. */
export const usDriverLicenseRules: readonly UsDriverLicenseRule[] = [
  state("AL", "alabama", 8, "\\d{1,8}", "\\d{0}"),
  state("AK", "alaska", 7, "\\d{1,7}", "\\d{0}"),
  state("AZ", "arizona", 9, "[A-Z]\\d{8}|\\d{9}", "[A-Z]\\d{0,7}|\\d{1,8}"),
  state("AR", "arkansas", 9, "\\d{4,9}", "\\d{1,3}"),
  state("CA", "california", 8, "[A-Z]\\d{7}", "[A-Z]\\d{0,6}"),
  state(
    "CO",
    "colorado",
    9,
    "\\d{9}|[A-Z]\\d{3,6}|[A-Z]{2}\\d{2,5}",
    "\\d{1,8}|[A-Z]\\d{0,2}|[A-Z]{2}\\d{0,1}",
  ),
  state("CT", "connecticut", 9, "\\d{9}", "\\d{1,8}"),
  state("DE", "delaware", 7, "\\d{1,7}", "\\d{0}"),
  state("DC", "district of columbia", 9, "\\d{7}|\\d{9}", "\\d{1,6}|\\d{8}"),
  state("FL", "florida", 13, "[A-Z]\\d{12}", "[A-Z]\\d{0,11}"),
  state("GA", "georgia", 9, "\\d{7,9}", "\\d{1,6}"),
  state("HI", "hawaii", 9, "[A-Z]\\d{8}|\\d{9}", "[A-Z]\\d{0,7}|\\d{1,8}"),
  state(
    "ID",
    "idaho",
    9,
    "[A-Z]{2}\\d{6}[A-Z]|\\d{9}",
    "[A-Z]{1,2}|[A-Z]{2}\\d{1,6}|[A-Z]{2}\\d{6}|\\d{1,8}",
  ),
  state("IL", "illinois", 12, "[A-Z]\\d{11}", "[A-Z]\\d{0,10}"),
  state("IN", "indiana", 10, "[A-Z]\\d{9}|\\d{9,10}", "[A-Z]\\d{0,8}|\\d{1,8}"),
  state(
    "IA",
    "iowa",
    9,
    "\\d{9}|\\d{3}[A-Z]{2}\\d{4}",
    "\\d{1,8}|\\d{3}[A-Z]{0,2}|\\d{3}[A-Z]{2}\\d{0,3}",
  ),
  state("KS", "kansas", 9, "[A-Z]\\d{8}|\\d{9}", "[A-Z]\\d{0,7}|\\d{1,8}"),
  state("KY", "kentucky", 9, "[A-Z]\\d{8}|\\d{9}", "[A-Z]\\d{0,7}|\\d{1,8}"),
  state("LA", "louisiana", 9, "\\d{1,9}", "\\d{0}"),
  state("ME", "maine", 8, "\\d{7,8}|\\d{7}[A-Z]", "\\d{1,6}|\\d{7}"),
  state("MD", "maryland", 13, "[A-Z]\\d{12}", "[A-Z]\\d{0,11}"),
  state(
    "MA",
    "massachusetts",
    9,
    "[A-Z]\\d{8}|\\d{9}",
    "[A-Z]\\d{0,7}|\\d{1,8}",
  ),
  state("MI", "michigan", 13, "[A-Z]\\d{12}", "[A-Z]\\d{0,11}"),
  state("MN", "minnesota", 13, "[A-Z]\\d{12}", "[A-Z]\\d{0,11}"),
  state("MS", "mississippi", 9, "\\d{9}", "\\d{1,8}"),
  state(
    "MO",
    "missouri",
    10,
    "[A-Z]\\d{5,9}|[A-Z]\\d{6}R|\\d{8}[A-Z]{2}|\\d{9}[A-Z]|\\d{9}",
    "[A-Z]\\d{0,4}|\\d{1,8}|\\d{8}[A-Z]{0,1}|\\d{9}",
  ),
  state(
    "MT",
    "montana",
    14,
    "[A-Z]\\d{8}|\\d{9}|\\d{13,14}",
    "[A-Z]\\d{0,7}|\\d{1,8}|\\d{10,12}",
  ),
  state("NE", "nebraska", 9, "[A-Z]\\d{6,8}", "[A-Z]\\d{0,5}"),
  state(
    "NV",
    "nevada",
    12,
    "\\d{9,10}|\\d{12}|X\\d{8}",
    "\\d{1,8}|\\d{11}|X\\d{0,7}",
  ),
  state(
    "NH",
    "new hampshire",
    10,
    "\\d{2}[A-Z]{3}\\d{5}",
    "\\d{0,2}|\\d{2}[A-Z]{0,3}|\\d{2}[A-Z]{3}\\d{0,4}",
  ),
  state("NJ", "new jersey", 15, "[A-Z]\\d{14}", "[A-Z]\\d{0,13}"),
  state("NM", "new mexico", 9, "\\d{8,9}", "\\d{1,7}"),
  state(
    "NY",
    "new york",
    19,
    "[A-Z]\\d{7}|[A-Z]\\d{18}|\\d{8,9}|\\d{16}|[A-Z]{8}",
    "[A-Z]\\d{0,6}|[A-Z]\\d{8,17}|\\d{1,7}|\\d{10,15}|[A-Z]{1,7}",
  ),
  state("NC", "north carolina", 12, "\\d{1,12}", "\\d{0}"),
  state(
    "ND",
    "north dakota",
    9,
    "[A-Z]{3}\\d{6}|\\d{9}",
    "[A-Z]{1,3}|[A-Z]{3}\\d{0,5}|\\d{1,8}",
  ),
  state(
    "OH",
    "ohio",
    9,
    "[A-Z]\\d{4,8}|[A-Z]{2}\\d{3,7}|\\d{8}",
    "[A-Z]\\d{0,3}|[A-Z]{2}\\d{0,2}|\\d{1,7}",
  ),
  state("OK", "oklahoma", 10, "[A-Z]\\d{9}|\\d{9}", "[A-Z]\\d{0,8}|\\d{1,8}"),
  state("OR", "oregon", 9, "\\d{1,9}", "\\d{0}"),
  state("PA", "pennsylvania", 8, "\\d{8}", "\\d{1,7}"),
  state(
    "RI",
    "rhode island",
    7,
    "\\d{7}|[A-Z]\\d{6}",
    "\\d{1,6}|[A-Z]\\d{0,5}",
  ),
  state("SC", "south carolina", 11, "\\d{5,11}", "\\d{1,4}"),
  state("SD", "south dakota", 12, "\\d{6,10}|\\d{12}", "\\d{1,5}|\\d{11}"),
  state("TN", "tennessee", 9, "\\d{7,9}", "\\d{1,6}"),
  state("TX", "texas", 8, "\\d{7,8}", "\\d{1,6}"),
  state("UT", "utah", 10, "\\d{4,10}", "\\d{1,3}"),
  state("VT", "vermont", 8, "\\d{8}|\\d{7}A", "\\d{1,7}"),
  state(
    "VA",
    "virginia",
    12,
    "[A-Z]\\d{8,11}|\\d{9}",
    "[A-Z]\\d{0,7}|\\d{1,8}|\\d{10}",
  ),
  state("WA", "washington", 12, "[A-Z][A-Z0-9*]{11}", "[A-Z][A-Z0-9*]{0,10}"),
  state(
    "WV",
    "west virginia",
    8,
    "\\d{7}|[A-Z]{1,2}\\d{5,6}",
    "\\d{1,6}|[A-Z]{1,2}\\d{0,4}",
  ),
  state("WI", "wisconsin", 14, "[A-Z]\\d{13}", "[A-Z]\\d{0,12}"),
  state("WY", "wyoming", 10, "\\d{9,10}", "\\d{1,8}"),
];

const BY_KEY = new Map<string, UsDriverLicenseRule>();
for (const rule of usDriverLicenseRules) {
  BY_KEY.set(rule.code.toLowerCase(), rule);
  BY_KEY.set(rule.name, rule);
}

const FALLBACK_MAX = 20;
const FALLBACK_FULL = /^[A-Z0-9]{4,20}$/u;
const FALLBACK_PARTIAL = /^[A-Z0-9]{1,3}$/u;

function regionKey(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replaceAll(/[.]/gu, "")
    .replaceAll(/\s+/gu, " ");
}

function lookupState(region: string): UsDriverLicenseRule | null {
  const key = regionKey(region);
  const direct = BY_KEY.get(key);
  if (direct) return direct;
  const tail = key.split(/[\s/-]/u).at(-1) ?? "";
  if (tail.length === 2) return BY_KEY.get(tail) ?? null;
  return null;
}

function selectedState(
  context?: FieldFormatterContext,
): UsDriverLicenseRule | null {
  const country = normalizeCountryCode(contextValue(context, "issuingCountry"));
  if (country && country !== "US") return null;
  const region = contextValue(context, "issuingRegion");
  if (!region) return null;
  return lookupState(region);
}

function canonicalLicense(
  value: string,
  context?: FieldFormatterContext,
): string {
  const rule = selectedState(context);
  const max = rule?.max ?? FALLBACK_MAX;
  const alphabet = rule?.code === "WA" ? /[^A-Z0-9*]/gu : /[^A-Z0-9]/gu;
  return value.toUpperCase().replaceAll(alphabet, "").slice(0, max);
}

function validateLicense(
  value: string,
  context?: FieldFormatterContext,
): FieldValidation {
  if (value.length === 0) return validInput;
  const rule = selectedState(context);
  if (!rule) {
    if (FALLBACK_FULL.test(value) || FALLBACK_PARTIAL.test(value)) {
      return validInput;
    }
    return statusValidation("invalid", "Use letters and digits.");
  }
  if (rule.full.test(value)) return validInput;
  if (value.length < rule.max && rule.partial.test(value)) return validInput;
  return statusValidation(
    "invalid",
    `Doesn't match a ${rule.name} licence number.`,
  );
}

export const driversLicenseNumberFormatter: FieldFormatter = maskedFormatter({
  canonicalize: canonicalLicense,
  format: (canonical) => canonical,
  validate: validateLicense,
  inputAttributes: () => textAttributes("off", { capitals: "characters" }),
});
