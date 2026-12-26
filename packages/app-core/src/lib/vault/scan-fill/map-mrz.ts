/**
 * Map MRZ field values onto vault item fields.
 *
 * Ids follow the passport and identity-document packs. Check digits are not
 * recomputed here; the caller decides confidence from `parseItemFormat`.
 */

import type { FieldValues } from "@opensesame/vault-item-types";
import type {
  ScanFillConfidence,
  ScanFillFieldCandidate,
  ScanFillMrzTypeId,
} from "./types.js";

/** Pack order: document section, then holder. MRZ does not carry the rest. */
const FIELDS: Readonly<Record<ScanFillMrzTypeId, readonly string[]>> = {
  passport: [
    "issuingCountry",
    "documentNumber",
    "documentType",
    "expiresAt",
    "fullName",
    "nationality",
    "dateOfBirth",
    "sex",
  ],
  "identity-document": [
    "documentKind",
    "documentNumber",
    "issuingCountry",
    "expiresAt",
    "fullName",
    "dateOfBirth",
  ],
};

/**
 * Vault-core stores an MRZ name with the surname first (`SPECIMEN TEST` for
 * `SPECIMEN<<TEST`). The person-name fields and the preview read given name
 * then surname (`TEST SPECIMEN`). A single token is unchanged.
 */
function givenThenSurname(stored: string): string {
  const trimmed = stored.trim();
  // Low-confidence names keep `<<` between the surname words and the given
  // names (`GARCIA LOPEZ<<ANNA MARIA`). A space-separated line still treats
  // the first token as the surname (`SPECIMEN ANNA MARIA`).
  if (trimmed.includes("<<")) {
    const parts = trimmed
      .split("<<")
      .map((part) => part.trim())
      .filter((part) => part !== "");
    if (parts.length < 2) {
      return trimmed.replaceAll("<<", " ").replaceAll(/\s+/gu, " ").trim();
    }
    const [surname, ...given] = parts;
    return `${given.join(" ")} ${surname}`.replaceAll(/\s+/gu, " ").trim();
  }
  const parts = trimmed.split(/\s+/u).filter(Boolean);
  if (parts.length < 2) return trimmed;
  const [surname, ...given] = parts;
  return `${given.join(" ")} ${surname}`;
}

export function mapMrzFields(
  typeId: ScanFillMrzTypeId,
  values: FieldValues,
  confidence: ScanFillConfidence,
): ScanFillFieldCandidate[] {
  const candidates: ScanFillFieldCandidate[] = [];
  for (const fieldId of FIELDS[typeId]) {
    const value = values[fieldId];
    if (typeof value !== "string") continue;
    const trimmed = value.trim();
    if (trimmed === "") continue;
    const shown = fieldId === "fullName" ? givenThenSurname(trimmed) : trimmed;
    candidates.push({ fieldId, value: shown, confidence });
  }
  return candidates;
}
