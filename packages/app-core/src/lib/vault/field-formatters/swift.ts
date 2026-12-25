/**
 * SWIFT/BIC (ISO 9362): 4 letters, a country, a location, an optional branch.
 * Stored compact and uppercase; shown in those groups.
 */
import {
  maskedFormatter,
  statusValidation,
  textAttributes,
  validInput,
} from "./generic.js";
import type { FieldFormatter } from "./types.js";

const GAPS = [4, 6, 8];

function canonicalSwift(value: string): string {
  let out = "";
  for (const char of value.toUpperCase()) {
    if (out.length >= 11) break;
    const letter = char >= "A" && char <= "Z";
    const digit = char >= "0" && char <= "9";
    if (out.length < 6) {
      if (letter) out += char;
      continue;
    }
    if (letter || digit) out += char;
  }
  return out;
}

function formatSwift(value: string): string {
  let out = "";
  for (let index = 0; index < value.length; index += 1) {
    if (GAPS.includes(index)) out += " ";
    out += value.charAt(index);
  }
  const complete = value.length === 8 || value.length === 11;
  if (!complete && value.length < 11 && GAPS.includes(value.length)) {
    out += " ";
  }
  return out;
}

export const swiftFormatter: FieldFormatter = maskedFormatter({
  canonicalize: canonicalSwift,
  format: formatSwift,
  validate(value) {
    if (value.length === 0) return validInput;
    if (value.length < 8 || value.length === 9 || value.length === 10) {
      return validInput;
    }
    if (value.length === 8 || value.length === 11) return validInput;
    return statusValidation("invalid", "A SWIFT code is 8 or 11 characters.");
  },
  inputAttributes: () => textAttributes("off", { capitals: "characters" }),
});
