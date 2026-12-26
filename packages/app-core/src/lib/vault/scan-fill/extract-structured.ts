/**
 * Find an ICAO 9303 MRZ inside noisy OCR text.
 *
 * Line cleanup strips non-MRZ characters, joins fragments into a TD3 (44×2)
 * or TD1 (30×3) block, and swaps O/0 only in positions where just one of
 * those characters is legal. Check digits stay in `@opensesame/vault-core`:
 * `parseItemFormat` success is high confidence, a shaped block it rejects is
 * a partial read at low confidence.
 */

import { parseItemFormat } from "@opensesame/vault-core";
import type { FieldValues } from "@opensesame/vault-item-types";
import { mapMrzFields } from "./map-mrz.js";
import type { ScanFillConfidence, ScanFillMrzTypeId } from "./types.js";

export type StructuredScanHit = Readonly<{
  typeId: ScanFillMrzTypeId;
  /** Cleaned MRZ passed to `parseItemFormat`, one line per row. */
  mrz: string;
  confidence: ScanFillConfidence;
  values: FieldValues;
  candidates: ReturnType<typeof mapMrzFields>;
}>;

export type StructuredScanHits = Readonly<{
  hits: readonly StructuredScanHit[];
}>;

const PASSPORT_TYPES: ReadonlyMap<string, string> = new Map([
  ["P<", "ordinary"],
  ["PO", "official"],
  ["PD", "diplomatic"],
  ["PS", "service"],
  ["PE", "emergency"],
]);

/** Lengths of one or more complete TD1 or TD3 lines glued together. */
const EXACT_LENGTHS = new Set([30, 44, 60, 88, 90, 132]);
const ANCHORS = /(?:P<|PO|PD|PS|PE|I<|ID)/gu;

type LineSpec = Readonly<{
  typeId: ScanFillMrzTypeId;
  width: number;
  lineCount: number;
  /** `D` digit (O→0), `L` letter or filler (0→O), `A` either (unchanged). */
  classes: readonly string[];
  prefix: RegExp;
  unchecked: (lines: readonly string[]) => FieldValues;
}>;

const TD3: LineSpec = {
  typeId: "passport",
  width: 44,
  lineCount: 2,
  classes: [
    "L".repeat(44),
    `${"A".repeat(9)}D${"L".repeat(3)}${"D".repeat(7)}A${"D".repeat(7)}${"A".repeat(14)}DD`,
  ],
  prefix: /^(?:P<|PO|PD|PS|PE)/u,
  unchecked: uncheckedPassport,
};

const TD1: LineSpec = {
  typeId: "identity-document",
  width: 30,
  lineCount: 3,
  // ICAO 9303 Part 5, TD1 line 2, 0-based. Birth is 0–5, its check is 6,
  // sex is 7, expiry digits are 8–13, the expiry check is 14 (class D), and
  // nationality is 15–17 (class L). An O in Oman (`OMN`) stays a letter.
  // Index 14 is the check digit, so class D there is the ICAO position.
  classes: [
    `${"L".repeat(5)}${"A".repeat(9)}D${"A".repeat(15)}`,
    `${"D".repeat(7)}A${"D".repeat(7)}${"L".repeat(3)}${"A".repeat(11)}D`,
    "L".repeat(30),
  ],
  prefix: /^I[A-Z<]/u,
  unchecked: uncheckedIdentity,
};

const SPECS: readonly LineSpec[] = [TD3, TD1];

/** Stop a page of long OCR lines from crossing every window with every tail. */
export const MAX_MRZ_SEQUENCES = 32;

function lineScore(line: string): number {
  let score = 0;
  if (line.startsWith("P<") || /^I[A-Z<]/u.test(line)) score += 8;
  const fillers = line.split("<").length - 1;
  if (fillers > 0) score += 4 + Math.min(fillers, 6);
  return score;
}

function windowStarts(length: number, width: number): number[] {
  const extra = length - width;
  if (extra <= 0) return [0];
  // One inserted character must stay findable. Past a dozen extras, sample.
  const step = extra > 12 ? Math.ceil(extra / 12) : 1;
  const starts = new Set<number>([0, extra]);
  for (let start = 0; start <= extra; start += step) starts.add(start);
  return [...starts].sort((left, right) => left - right);
}

function cutProsePrefix(compact: string): string {
  // A false hit inside prose (PE in SPECIMEN, PO in PASSPORT) must not hide
  // a later real anchor whose tail is one or more complete MRZ lines.
  for (const match of compact.matchAll(ANCHORS)) {
    if (match.index === 0) return compact;
    const tail = compact.slice(match.index);
    if (!EXACT_LENGTHS.has(tail.length)) continue;
    const prefix = compact.slice(0, match.index);
    if (prefix.length > 24 || /[\d<]/u.test(prefix)) continue;
    return tail;
  }
  return compact;
}

function keepFragment(fragment: string): boolean {
  if (fragment.length >= 8) return true;
  return fragment.includes("<") && fragment.length >= 4;
}

function mrzFragments(text: string): string[] {
  const fragments: string[] = [];
  for (const physical of text.split(/\r?\n/u)) {
    const compact = cutProsePrefix(
      physical.toUpperCase().replace(/[^A-Z0-9<]/gu, ""),
    );
    if (keepFragment(compact)) fragments.push(compact);
  }
  return fragments;
}

/**
 * Ways to join OCR rows into lines of `width`. A row that is already an
 * exact multiple of `width` is split and not glued to its neighbors. A row
 * that is longer, but not a multiple, is searched as width-sized windows.
 * Each window stays adjacent to the rows that follow it. The cross product
 * of those windows is capped so a page of long lines cannot hang the scan.
 */
function assembleSequences(
  fragments: readonly string[],
  width: number,
): string[][] {
  if (fragments.length === 0) return [];
  const frag = fragments[0] ?? "";
  const rest = fragments.slice(1);
  if (frag.length >= width && frag.length % width === 0) {
    const lines: string[] = [];
    for (let offset = 0; offset < frag.length; offset += width) {
      lines.push(frag.slice(offset, offset + width));
    }
    const tails = assembleSequences(rest, width);
    const sequences: string[][] =
      tails.length === 0
        ? [lines]
        : tails.slice(0, MAX_MRZ_SEQUENCES).map((tail) => [...lines, ...tail]);
    // An exact multiple can still hide an off-grid row: a noise prefix plus
    // a filler suffix. Aligned splits stay. When the row has fillers, also
    // try bounded windows so that row is not skipped.
    if (!frag.includes("<") || sequences.length >= MAX_MRZ_SEQUENCES) {
      return sequences;
    }
    const ranked = windowStarts(frag.length, width).sort((left, right) => {
      const leftLine = frag.slice(left, left + width);
      const rightLine = frag.slice(right, right + width);
      return lineScore(rightLine) - lineScore(leftLine) || left - right;
    });
    for (const start of ranked) {
      if (start % width === 0) continue;
      const line = frag.slice(start, start + width);
      if (tails.length === 0) sequences.push([line]);
      else {
        for (const tail of tails) {
          sequences.push([line, ...tail]);
          if (sequences.length >= MAX_MRZ_SEQUENCES) return sequences;
        }
      }
      if (sequences.length >= MAX_MRZ_SEQUENCES) return sequences;
    }
    return sequences;
  }
  if (frag.length > width) {
    // Prose without MRZ fillers cannot become a valid row. Skip it instead of
    // gluing the first window to real MRZ lines below.
    if (!frag.includes("<")) return assembleSequences(rest, width);
    // A row that does look like an MRZ keeps both ends and a bounded sample,
    // ranked so a real line survives the cap.
    const starts = windowStarts(frag.length, width);
    const tails = assembleSequences(rest, width);
    const ranked = [...starts].sort((left, right) => {
      const leftLine = frag.slice(left, left + width);
      const rightLine = frag.slice(right, right + width);
      return lineScore(rightLine) - lineScore(leftLine) || left - right;
    });
    const sequences: string[][] = [];
    for (const start of ranked) {
      const line = frag.slice(start, start + width);
      if (tails.length === 0) sequences.push([line]);
      else {
        for (const tail of tails) {
          sequences.push([line, ...tail]);
          if (sequences.length >= MAX_MRZ_SEQUENCES) return sequences;
        }
      }
      if (sequences.length >= MAX_MRZ_SEQUENCES) return sequences;
    }
    return sequences;
  }
  let combined = "";
  let end = 0;
  while (end < fragments.length) {
    const next = fragments[end] ?? "";
    if (next.length >= width) break;
    if (combined.length + next.length > width) break;
    combined += next;
    end += 1;
    if (combined.length === width) break;
  }
  if (combined.length === width) {
    const tails = assembleSequences(fragments.slice(end), width);
    if (tails.length === 0) return [[combined]];
    return tails.slice(0, MAX_MRZ_SEQUENCES).map((tail) => [combined, ...tail]);
  }
  return assembleSequences(rest, width);
}

function correctLine(line: string, classes: string): string {
  let out = "";
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index] ?? "";
    const kind = classes[index];
    if (kind === "D" && char === "O") {
      out += "0";
      continue;
    }
    if (kind === "L" && char === "0") {
      out += "O";
      continue;
    }
    out += char;
  }
  return out;
}

/**
 * Keep the `<<` boundary between surname and given names. Single fillers
 * become spaces, so `GARCIA<LOPEZ<<ANNA<MARIA` stays separable.
 */
function nameFromMrz(value: string): string {
  return value
    .split(/<{2,}/u)
    .map((part) => part.replaceAll("<", " ").replaceAll(/\s+/gu, " ").trim())
    .filter((part) => part !== "")
    .join("<<");
}

/** ICAO country code, including `<` filler (`D<<` is Germany). `<<<` is empty. */
function letters(value: string): string | null {
  if (!/^[A-Z<]{3}$/u.test(value)) return null;
  const stripped = value.replaceAll("<", "");
  return /[A-Z]/u.test(stripped) ? stripped : null;
}

function put(
  values: Record<string, string>,
  id: string,
  value: string | null | undefined,
): void {
  if (value) values[id] = value;
}

/**
 * YYMMDD to the ISO date the vault stores. Not a check digit: a rejected MRZ
 * still needs a date-shaped field when the six characters are a real day.
 */
function isoDate(year: number, month: string, day: string): string | null {
  const date = new Date(Date.UTC(year, Number(month) - 1, Number(day)));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== Number(month) - 1 ||
    date.getUTCDate() !== Number(day)
  ) {
    return null;
  }
  return `${year}-${month}-${day}`;
}

function dateFromMrz(raw: string, birthday: boolean): string | null {
  if (!/^\d{6}$/u.test(raw)) return null;
  const yy = Number(raw.slice(0, 2));
  const month = raw.slice(2, 4);
  const day = raw.slice(4, 6);
  const now = new Date();
  const pivot = now.getUTCFullYear() % 100;
  // Current-year YY is this century (`<=`), then a date still in the future
  // rolls back 100. `yy < pivot` made today's year 19xx.
  let year = birthday
    ? yy <= pivot
      ? 2000 + yy
      : 1900 + yy
    : 2000 + yy;
  if (!birthday && year > now.getUTCFullYear() + 20) year = 1900 + yy;
  if (birthday) {
    const stamped = Date.UTC(year, Number(month) - 1, Number(day));
    const today = Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate(),
    );
    if (stamped > today) year -= 100;
  }
  return isoDate(year, month, day);
}

function uncheckedPassport(lines: readonly string[]): FieldValues {
  const first = lines[0] ?? "";
  const second = lines[1] ?? "";
  const values: Record<string, string> = {};
  put(values, "documentType", PASSPORT_TYPES.get(first.slice(0, 2)));
  put(values, "issuingCountry", letters(first.slice(2, 5)));
  put(values, "fullName", nameFromMrz(first.slice(5)));
  put(values, "documentNumber", second.slice(0, 9).replaceAll("<", ""));
  put(values, "nationality", letters(second.slice(10, 13)));
  put(values, "dateOfBirth", dateFromMrz(second.slice(13, 19), true));
  const sex = second[20];
  put(values, "sex", sex === "M" || sex === "F" || sex === "X" ? sex : null);
  put(values, "expiresAt", dateFromMrz(second.slice(21, 27), false));
  return values;
}

function uncheckedIdentity(lines: readonly string[]): FieldValues {
  const first = lines[0] ?? "";
  const second = lines[1] ?? "";
  const third = lines[2] ?? "";
  const values: Record<string, string> = {};
  put(values, "documentKind", "identity card");
  put(values, "documentNumber", first.slice(5, 14).replaceAll("<", ""));
  put(values, "issuingCountry", letters(first.slice(2, 5)));
  put(values, "fullName", nameFromMrz(third));
  put(values, "dateOfBirth", dateFromMrz(second.slice(0, 6), true));
  // Expiry digits are ICAO positions 9–14, indexes 8–13. Index 7 is sex.
  put(values, "expiresAt", dateFromMrz(second.slice(8, 14), false));
  return values;
}

function hasCore(values: FieldValues): boolean {
  return (
    typeof values.documentNumber === "string" &&
    values.documentNumber !== "" &&
    typeof values.fullName === "string" &&
    values.fullName !== ""
  );
}

function hitOf(
  typeId: ScanFillMrzTypeId,
  mrz: string,
  confidence: ScanFillConfidence,
  values: FieldValues,
): StructuredScanHit {
  const candidates = mapMrzFields(typeId, values, confidence);
  const fullName = values.fullName;
  const stored =
    typeof fullName === "string"
      ? fullName.replaceAll("<<", " ").replaceAll(/\s+/gu, " ").trim()
      : fullName;
  return {
    typeId,
    mrz,
    confidence,
    values: stored === fullName ? values : { ...values, fullName: stored },
    candidates,
  };
}

function hitsFor(
  spec: LineSpec,
  fragments: readonly string[],
): StructuredScanHit[] {
  const sequences = assembleSequences(fragments, spec.width);
  const hits: StructuredScanHit[] = [];
  for (const lines of sequences) {
    for (let index = 0; index + spec.lineCount <= lines.length; index += 1) {
      const corrected = spec.classes.map((classes, row) =>
        correctLine(lines[index + row] ?? "", classes),
      );
      if (!spec.prefix.test(corrected[0] ?? "")) continue;
      const mrz = corrected.join("\n");
      const parsed = parseItemFormat(spec.typeId, mrz);
      if (parsed) {
        const localName = spec.unchecked(corrected).fullName;
        const values =
          typeof localName === "string" && localName !== ""
            ? { ...parsed.values, fullName: localName }
            : parsed.values;
        hits.push(hitOf(spec.typeId, mrz, "high", values));
        index += spec.lineCount - 1;
        continue;
      }
      const values = spec.unchecked(corrected);
      if (!hasCore(values)) continue;
      hits.push(hitOf(spec.typeId, mrz, "low", values));
      // Only a verified parse consumes its following rows. A low-confidence
      // hit may sit on prose glued ahead of a real MRZ block; the next row
      // can still start that block, so advance by one.
    }
  }
  return hits;
}

function dedupe(hits: readonly StructuredScanHit[]): StructuredScanHit[] {
  const seen = new Set<string>();
  const unique: StructuredScanHit[] = [];
  for (const hit of hits) {
    const key = `${hit.typeId}\n${hit.mrz}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(hit);
  }
  return unique;
}

function preferVerified(
  hits: readonly StructuredScanHit[],
): StructuredScanHit[] {
  const verified = hits.filter((hit) => hit.confidence === "high");
  return verified.length > 0 ? verified : [...hits];
}

export function extractStructuredFromText(text: string): StructuredScanHits {
  if (text.trim() === "") return { hits: [] };
  const fragments = mrzFragments(text);
  if (fragments.length === 0) return { hits: [] };
  return {
    hits: preferVerified(
      dedupe(SPECS.flatMap((spec) => hitsFor(spec, fragments))),
    ),
  };
}
