/**
 * Driving-licence numbers. US states use the shapes publishers document;
 * every other country keeps uppercase letters and digits. Field order on the
 * item is a later chunk — the patterns live here.
 */
import {
  codeAttributes,
  contextValue,
  invalidInput,
  maskedFormatter,
  normalizeCountryCode,
  validInput,
} from "./generic.js";
import type {
  FieldFormatter,
  FieldFormatterContext,
  FieldValidation,
} from "./index.js";
import { type NumberPattern, numberPattern } from "./number-pattern.js";

/** Shapes a US jurisdiction documents for the number it prints. */
const STATES = `
AL alabama D1-8
AK alaska D1-7
AZ arizona LD8|D9
AR arkansas D4-9
CA california LD7
CO colorado D9|LD3-6|L2D2-5
CT connecticut D9
DE delaware D1-7
DC district of columbia D7|D9
FL florida LD12
GA georgia D7-9
HI hawaii LD8|D9
ID idaho L2D6L|D9
IL illinois LD11
IN indiana LD9|D9-10
IA iowa D9|D3L2D4
KS kansas LD8|D9
KY kentucky LD8|D9
LA louisiana D1-9
ME maine D7-8|D7L
MD maryland LD12
MA massachusetts LD8|D9
MI michigan LD12
MN minnesota LD12
MS mississippi D9
MO missouri LD5-9|LD6r|D8L2|D9L|D9
MT montana LD8|D9|D13-14
NE nebraska LD6-8
NV nevada D9-10|D12|xD8
NH new hampshire D2L3D5
NJ new jersey LD14
NM new mexico D8-9
NY new york LD7|LD18|D8-9|D16|L8
NC north carolina D1-12
ND north dakota L3D6|D9
OH ohio LD4-8|L2D3-7|D8
OK oklahoma LD9|D9
OR oregon D1-9
PA pennsylvania D8
RI rhode island D7|LD6
SC south carolina D5-11
SD south dakota D6-10|D12
TN tennessee D7-9
TX texas D7-8
UT utah D4-10
VT vermont D8|D7a
VA virginia LD8-11|D9
WA washington LW11
WV west virginia D7|L1-2D5-6
WI wisconsin LD13
WY wyoming D9-10`;

type StateRule = {
  readonly code: string;
  readonly name: string;
  readonly number: NumberPattern;
};

const BY_KEY = new Map<string, StateRule>();
for (const row of STATES.trim().split("\n")) {
  const cut = row.lastIndexOf(" ");
  const code = row.slice(0, 2);
  const name = row.slice(3, cut);
  const rule = { code, name, number: numberPattern(row.slice(cut + 1)) };
  BY_KEY.set(code.toLowerCase(), rule);
  BY_KEY.set(name, rule);
}

/** Every other country: letters and digits. */
const OTHER = numberPattern("X4-20");

function regionKey(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replaceAll(/[.]/gu, "")
    .replaceAll(/\s+/gu, " ");
}

function lookupState(region: string): StateRule | null {
  const key = regionKey(region);
  const direct = BY_KEY.get(key);
  if (direct) return direct;
  const tail = key.split(/[\s/-]/u).at(-1) ?? "";
  if (tail.length === 2) return BY_KEY.get(tail) ?? null;
  return null;
}

function selectedState(context?: FieldFormatterContext): StateRule | null {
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
  const max = (rule?.number ?? OTHER).max;
  const alphabet = rule?.code === "WA" ? /[^A-Z0-9*]/gu : /[^A-Z0-9]/gu;
  return value.toUpperCase().replaceAll(alphabet, "").slice(0, max);
}

function validateLicense(
  value: string,
  context?: FieldFormatterContext,
): FieldValidation {
  const rule = selectedState(context);
  if (value === "" || (rule?.number ?? OTHER).fits(value)) return validInput;
  return invalidInput(
    rule
      ? `Doesn't match a ${rule.name} licence number.`
      : "Use letters and digits.",
  );
}

export const driversLicenseNumberFormatter: FieldFormatter = maskedFormatter({
  canonicalize: canonicalLicense,
  validate: validateLicense,
  inputAttributes: () => codeAttributes(),
});
