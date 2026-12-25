/**
 * UUID licence keys. Stored as 32 lowercase hex digits; shown 8-4-4-4-12.
 * The version and variant nibbles match the item-format parser.
 */
import {
  maskedFormatter,
  statusValidation,
  textAttributes,
  validInput,
} from "./generic.js";
import type { FieldFormatter } from "./types.js";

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
