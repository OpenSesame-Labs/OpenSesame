/**
 * Map OCR text onto vault fields.
 *
 * Checksums stay in `@opensesame/vault-core`: `detectItemFormats` and
 * `bestItemFormat` run before any label heuristic, and `cardChecksumValid`
 * / `parseItemFormat` decide a card or bank hit. A passing checksum is
 * high confidence. Everything else is low. This branch has no
 * field-formatters module, so display normalization (a two-digit card
 * year stored as 20YY, and a person-name record) is inline.
 */

import {
  bestItemFormat,
  cardChecksumValid,
  detectItemFormats,
  parseItemFormat,
} from "@opensesame/vault-core";
import type { FieldValue, FieldValues } from "@opensesame/vault-item-types";
import type {
  ScanFillConfidence,
  ScanFillFieldCandidate,
  ScanFillMapContext,
} from "./types.js";

const MAX_CHARS = 20_000;
const MAX_PAN_WINDOWS = 48;

const HEURISTIC_TYPES: ReadonlySet<string> = new Set([
  "card",
  "bank-account",
  "health-insurance",
  "membership",
  "contact",
  "address",
  "account",
  "note",
]);

/** Native kinds that share field ids with the typed item of the same name. */
const NATIVE_KIND: Readonly<Record<string, string>> = {
  account: "account",
  card: "card",
  note: "note",
};

/**
 * Field ids that belong to one table. Shared ids (`phone`, `portal`,
 * `expiresAt`) stay unmapped until the scan names a type.
 */
const FIELD_OWNER: Readonly<Record<string, string>> = {
  accountHolder: "bank-account",
  accountNumber: "bank-account",
  accountType: "bank-account",
  address: "contact",
  bank: "bank-account",
  branchAddress: "bank-account",
  branchPhone: "bank-account",
  brand: "card",
  cardholder: "card",
  code: "card",
  company: "contact",
  dateOfBirth: "contact",
  effectiveFrom: "health-insurance",
  emails: "contact",
  expMonth: "card",
  expYear: "card",
  fullName: "contact",
  groupNumber: "health-insurance",
  iban: "bank-account",
  insurer: "health-insurance",
  joinedAt: "membership",
  memberId: "health-insurance",
  memberNumber: "membership",
  memberServices: "health-insurance",
  notes: "note",
  number: "card",
  onlineBanking: "bank-account",
  organisation: "membership",
  phones: "contact",
  pin: "bank-account",
  planName: "health-insurance",
  postal: "address",
  recipient: "address",
  role: "contact",
  routingNumber: "bank-account",
  rxBin: "health-insurance",
  rxGroup: "health-insurance",
  swift: "bank-account",
  tier: "membership",
  username: "account",
};

const FIELD_ORDER: Readonly<Record<string, readonly string[]>> = {
  account: ["username"],
  address: ["recipient", "postal", "phone"],
  "bank-account": [
    "bank",
    "accountHolder",
    "accountType",
    "accountNumber",
    "routingNumber",
    "iban",
    "swift",
    "pin",
    "branchPhone",
    "branchAddress",
    "onlineBanking",
  ],
  card: ["cardholder", "brand", "number", "expMonth", "expYear", "code"],
  contact: [
    "fullName",
    "company",
    "role",
    "emails",
    "phones",
    "address",
    "dateOfBirth",
  ],
  "health-insurance": [
    "insurer",
    "planName",
    "memberId",
    "groupNumber",
    "memberName",
    "effectiveFrom",
    "expiresAt",
    "memberServices",
    "portal",
    "rxBin",
    "rxGroup",
  ],
  membership: [
    "organisation",
    "memberNumber",
    "memberName",
    "tier",
    "joinedAt",
    "expiresAt",
    "phone",
    "portal",
  ],
  note: ["notes"],
};

const NAME_STOP: ReadonlySet<string> = new Set([
  "aba",
  "account",
  "american",
  "authorized",
  "bank",
  "business",
  "card",
  "cardholder",
  "code",
  "credit",
  "customer",
  "cvv",
  "cvc",
  "date",
  "debit",
  "diners",
  "discover",
  "exp",
  "expires",
  "expiry",
  "express",
  "gold",
  "good",
  "iban",
  "jcb",
  "maestro",
  "mastercard",
  "member",
  "month",
  "name",
  "number",
  "platinum",
  "prepaid",
  "routing",
  "security",
  "signature",
  "since",
  "swift",
  "thru",
  "through",
  "unionpay",
  "valid",
  "visa",
  "world",
  "year",
]);

const COUNTRY =
  /^(?:united states(?: of america)?|u\.?s\.?a\.?|canada|united kingdom)$/iu;

const FULL_DATE = /\d{1,2}\s*[/\-.]\s*\d{1,2}\s*[/\-.]\s*\d{2,4}/u;

const EXPIRY =
  /\b(?:valid\s*(?:thru|through)|good\s*thru|exp(?:iry|ires|iration)?)\b[:\s]*(\d{1,2})\s*[/-]\s*(\d{2}|\d{4})(?!\s*[/-]\d)/iu;

const SECURITY_CODE =
  /\b(?:cvv2?|cvc2?|cid|security\s*code)\b[:\s#]*(\d{3,4})\b/iu;

const CITY_LINE = /^(.+?),\s*([A-Za-z]{2})\s+(\d{5}(?:-\d{4})?)$/u;

const CITY_LINE_BARE = /^([A-Za-z .'-]+?)\s+([A-Z]{2})\s+(\d{5}(?:-\d{4})?)$/u;

const POSTAL_LINE = /^(.+?),\s*(.+?),\s*([A-Za-z]{2})\s+(\d{5}(?:-\d{4})?)$/u;

const UNIT = /^(?:apt|apartment|suite|ste|unit|#)\b/iu;

type Rule = Readonly<{
  fieldId: string;
  labels: readonly RegExp[];
  parse: (raw: string) => FieldValue | null;
  block?: boolean;
  multiple?: boolean;
}>;

const PHONE_LABELS = [/^(?:phone|tel(?:ephone)?|mobile)\b/iu] as const;

const URL_LABELS = [/^(?:portal|website|url)\b/iu] as const;

const HEALTH_RULES: readonly Rule[] = [
  {
    fieldId: "insurer",
    labels: [/^(?:insurer|payer|carrier|insurance(?:\s+company)?)\b/iu],
    parse: parseWords,
  },
  {
    fieldId: "planName",
    labels: [/^(?:plan(?:\s+name)?)\b/iu],
    parse: parseWords,
  },
  {
    fieldId: "memberId",
    labels: [/^(?:member\s*id|subscriber(?:\s*id)?)\b/iu],
    parse: parseId,
  },
  {
    fieldId: "groupNumber",
    labels: [/^(?:group(?:\s*(?:number|no|#))?|grp)\b/iu],
    parse: parseId,
  },
  {
    fieldId: "memberName",
    labels: [/^(?:member\s*name|patient|insured)\b/iu],
    parse: parsePerson,
  },
  {
    fieldId: "effectiveFrom",
    labels: [/^(?:effective(?:\s+from)?|eff)\b/iu],
    parse: parseDate,
  },
  {
    fieldId: "expiresAt",
    labels: [/^(?:expir(?:es|ation|y))\b/iu],
    parse: parseDate,
  },
  {
    fieldId: "memberServices",
    labels: [
      /^(?:member\s*services|customer\s*service|phone|tel(?:ephone)?)\b/iu,
    ],
    parse: parsePhone,
  },
  {
    fieldId: "portal",
    labels: URL_LABELS,
    parse: parseUrl,
  },
  {
    fieldId: "rxBin",
    labels: [/^(?:rx\s*bin|bin)\b/iu],
    parse: parseDigits(6, 8),
  },
  {
    fieldId: "rxGroup",
    labels: [/^(?:rx\s*group|rx\s*grp|rxgroup)\b/iu],
    parse: parseId,
  },
];

const MEMBERSHIP_RULES: readonly Rule[] = [
  {
    fieldId: "organisation",
    labels: [/^(?:organi[sz]ation|org|club|issuer)\b/iu],
    parse: parseWords,
  },
  {
    fieldId: "memberNumber",
    labels: [/^(?:member(?:ship)?\s*(?:number|no|#|id)|membership)\b/iu],
    parse: parseId,
  },
  {
    fieldId: "memberName",
    labels: [/^(?:member\s*name|member(?!\s*(?:number|no|#|id))|name)\b/iu],
    parse: parsePerson,
  },
  {
    fieldId: "tier",
    labels: [/^(?:tier|level|status)\b/iu],
    parse: parseWords,
  },
  {
    fieldId: "joinedAt",
    labels: [/^(?:joined(?:\s+at)?|member\s+since|since)\b/iu],
    parse: parseDate,
  },
  {
    fieldId: "expiresAt",
    labels: [/^(?:expir(?:es|ation|y))\b/iu],
    parse: parseDate,
  },
  {
    fieldId: "phone",
    labels: PHONE_LABELS,
    parse: parsePhone,
  },
  {
    fieldId: "portal",
    labels: URL_LABELS,
    parse: parseUrl,
  },
];

const CONTACT_RULES: readonly Rule[] = [
  {
    fieldId: "fullName",
    labels: [/^(?:full\s*name|name)\b/iu],
    parse: parsePerson,
  },
  {
    fieldId: "company",
    labels: [/^(?:company|organi[sz]ation|employer)\b/iu],
    parse: parseWords,
  },
  {
    fieldId: "role",
    labels: [/^(?:role|title|job)\b/iu],
    parse: parseWords,
  },
  {
    fieldId: "emails",
    labels: [/^(?:e-?mail|emails)\b/iu],
    parse: parseEmail,
    multiple: true,
  },
  {
    fieldId: "phones",
    labels: PHONE_LABELS,
    parse: parsePhone,
    multiple: true,
  },
  {
    fieldId: "address",
    labels: [/^address\b/iu],
    parse: parsePostal,
    block: true,
  },
  {
    fieldId: "dateOfBirth",
    labels: [/^(?:date\s*of\s*birth|dob|born)\b/iu],
    parse: (raw) => parseDate(raw, "birth"),
  },
];

const ADDRESS_RULES: readonly Rule[] = [
  {
    fieldId: "recipient",
    labels: [/^(?:recipient|addressee|name)\b/iu],
    parse: parsePerson,
  },
  {
    fieldId: "postal",
    labels: [/^(?:address|postal)\b/iu],
    parse: parsePostal,
    block: true,
  },
  {
    fieldId: "phone",
    labels: PHONE_LABELS,
    parse: parsePhone,
  },
];

const BANK_RULES: readonly Rule[] = [
  {
    fieldId: "bank",
    labels: [/^(?:bank|institution)\b/iu],
    parse: parseWords,
  },
  {
    fieldId: "accountHolder",
    labels: [/^(?:account\s*holder|holder|name)\b/iu],
    parse: parsePerson,
  },
  {
    fieldId: "accountType",
    labels: [/^(?:account\s*type|type)\b/iu],
    parse: parseAccountType,
  },
  {
    fieldId: "accountNumber",
    labels: [/^(?:account|acct|a\/c)(?:\s*(?:number|no|#))?\b/iu],
    parse: parseAccountNumber,
  },
  {
    fieldId: "swift",
    labels: [/^(?:swift(?:\s*\/\s*bic)?|bic)\b/iu],
    parse: parseSwift,
  },
  {
    fieldId: "pin",
    labels: [/^pin\b/iu],
    parse: parsePin,
  },
  {
    fieldId: "branchPhone",
    labels: [/^(?:branch\s*(?:telephone|phone)|telephone|phone)\b/iu],
    parse: parsePhone,
  },
  {
    fieldId: "branchAddress",
    labels: [/^(?:branch\s*address|address)\b/iu],
    parse: parsePostal,
    block: true,
  },
  {
    fieldId: "onlineBanking",
    labels: [/^(?:online\s*banking|website|url)\b/iu],
    parse: parseUrl,
  },
];

const ACCOUNT_RULES: readonly Rule[] = [
  {
    fieldId: "username",
    labels: [/^(?:user\s*name|username|user\s*id|login)\b/iu],
    parse: parseWords,
  },
];

function collapseSpace(value: string): string {
  return value.replace(/\s+/gu, " ").trim();
}

function linesOf(text: string): string[] {
  return text
    .split(/\r?\n/u)
    .map((line) => collapseSpace(line.replace(/^(?:[-*•]\s*)/u, "")))
    .filter((line) => line !== "");
}

/** ALL CAPS OCR becomes title case. Mixed case is left as printed. */
function titleCaseName(value: string): string {
  const collapsed = collapseSpace(value);
  if (collapsed === "" || collapsed !== collapsed.toUpperCase()) {
    return collapsed;
  }
  return collapsed
    .toLowerCase()
    .replace(
      /(^|[\s'-])([a-z])/gu,
      (_all, boundary: string, letter: string) =>
        `${boundary}${letter.toUpperCase()}`,
    );
}

function stringField(values: FieldValues, fieldId: string): string | null {
  const value = values[fieldId];
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

function hasContent(value: FieldValue): boolean {
  if (typeof value === "string") return value.trim() !== "";
  if (Array.isArray(value)) return value.some((item) => item.trim() !== "");
  return Object.values(value).some((item) => item.trim() !== "");
}

function recordParts(
  parts: Readonly<Record<string, string>>,
): Record<string, string> | null {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(parts)) {
    if (value.trim() !== "") out[key] = value;
  }
  return Object.keys(out).length === 0 ? null : out;
}

function personRecord(value: string): Record<string, string> | null {
  const titled = titleCaseName(value);
  if (titled === "" || COUNTRY.test(titled)) return null;
  const parts = titled.split(" ");
  if (parts.length < 2 || parts.length > 4) return null;
  if (parts.some((part) => !/^[A-Za-z][A-Za-z'.-]*$/u.test(part))) return null;
  if (parts.some((part) => NAME_STOP.has(part.toLowerCase()))) return null;
  const first = parts[0] ?? "";
  const last = parts[parts.length - 1] ?? "";
  const middle = parts.slice(1, -1).join(" ");
  return recordParts({ first, middle, last });
}

function nameString(value: string): string | null {
  const record = personRecord(value);
  if (!record) return null;
  return [record.first, record.middle, record.last].filter(Boolean).join(" ");
}

function parsePerson(raw: string): FieldValue | null {
  return personRecord(raw);
}

function parseWords(raw: string): FieldValue | null {
  const text = collapseSpace(raw).replace(/[.,;]+$/u, "");
  if (text === "" || text.length > 80) return null;
  if (!/[A-Za-z0-9]/u.test(text)) return null;
  return text;
}

function parseId(raw: string): FieldValue | null {
  const text = collapseSpace(raw).replace(/[.,;]+$/u, "");
  if (!/^[A-Za-z0-9][A-Za-z0-9-]{2,31}$/u.test(text)) return null;
  return text;
}

function parseDigits(
  min: number,
  max: number,
): (raw: string) => FieldValue | null {
  return (raw) => {
    const digits = raw.replace(/\D/gu, "");
    if (digits.length < min || digits.length > max) return null;
    if (raw.replace(/[\d\s-]/gu, "") !== "") return null;
    return digits;
  };
}

/**
 * Two-digit years. Birth dates use the current year as the top of the 20xx
 * window, then roll back a century when the date is still in the future.
 * Card and membership dates stay in this century unless they are more than
 * 20 years ahead (so 12/28 and 03/30 stay 2028 and 2030).
 */
function twoDigitYear(yy: number, mode: "birth" | "span"): number {
  const now = new Date();
  const full = now.getUTCFullYear();
  const pivot = full % 100;
  if (mode === "birth") return yy <= pivot ? 2000 + yy : 1900 + yy;
  const year = 2000 + yy;
  return year > full + 20 ? 1900 + yy : year;
}

function parseDate(raw: string, mode: "birth" | "span" = "span"): FieldValue | null {
  const text = collapseSpace(raw);
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(text);
  if (iso) {
    return validDate(iso[1] ?? "", iso[2] ?? "", iso[3] ?? "") ? text : null;
  }
  const parts = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/u.exec(text);
  if (!parts) return null;
  let month = Number(parts[1]);
  let day = Number(parts[2]);
  let year = Number(parts[3]);
  const twoDigit = (parts[3] ?? "").length === 2;
  if (twoDigit) year = twoDigitYear(year, mode);
  if (month > 12 && day <= 12) {
    const swap = month;
    month = day;
    day = swap;
  }
  if (twoDigit && mode === "birth") {
    const now = new Date();
    const stamped = Date.UTC(year, month - 1, day);
    const today = Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate(),
    );
    if (stamped > today) year -= 100;
  }
  const yyyy = String(year);
  const mm = String(month).padStart(2, "0");
  const dd = String(day).padStart(2, "0");
  if (!validDate(yyyy, mm, dd)) return null;
  return `${yyyy}-${mm}-${dd}`;
}

function validDate(
  yearText: string,
  monthText: string,
  dayText: string,
): boolean {
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

function parsePhone(raw: string): FieldValue | null {
  const trimmed = collapseSpace(raw);
  const plus = trimmed.startsWith("+");
  const digits = trimmed.replace(/\D/gu, "");
  if (digits.length < 7 || digits.length > 15) return null;
  if (trimmed.replace(/[\d\s().+-]/gu, "") !== "") return null;
  return plus ? `+${digits}` : digits;
}

function parseUrl(raw: string): FieldValue | null {
  const match = /\b(?:https?:\/\/|www\.)[^\s<>]+/iu.exec(raw);
  if (!match) return null;
  let url = match[0].replace(/[),.;]+$/u, "");
  if (url.toLowerCase().startsWith("www.")) url = `https://${url}`;
  return url;
}

function parseEmail(raw: string): FieldValue | null {
  const token = collapseSpace(raw).replace(/[),.;]+$/u, "");
  const match = detectItemFormats(token).find(
    (item) => item.typeId === "email-account",
  );
  return match ? stringField(match.values, "address") : null;
}

function parseAccountType(raw: string): FieldValue | null {
  const text = raw
    .toLowerCase()
    .replace(/[^a-z]+/gu, " ")
    .trim();
  if (text.includes("money market")) return "money-market";
  if (text.includes("check")) return "checking";
  if (text.includes("sav")) return "savings";
  if (text.includes("broker")) return "brokerage";
  if (text === "other") return "other";
  return null;
}

function parseAccountNumber(raw: string): FieldValue | null {
  const digits = raw.replace(/\D/gu, "");
  if (digits.length < 4 || digits.length > 17) return null;
  if (raw.replace(/[\d\s-]/gu, "") !== "") return null;
  const asBank = parseItemFormat("bank-account", digits);
  if (asBank && stringField(asBank.values, "routingNumber")) return null;
  if (parseItemFormat("card", digits)) return null;
  return digits;
}

function parseSwift(raw: string): FieldValue | null {
  const compact = raw.replace(/[^A-Za-z0-9]/gu, "").toUpperCase();
  if (!/^[A-Z]{4}[A-Z]{2}[A-Z0-9]{2}(?:[A-Z0-9]{3})?$/u.test(compact)) {
    return null;
  }
  return compact;
}

function parsePin(raw: string): FieldValue | null {
  const digits = raw.replace(/\D/gu, "");
  if (digits.length < 4 || digits.length > 8) return null;
  if (raw.replace(/[\d\s-]/gu, "") !== "") return null;
  return digits;
}

function parsePostal(raw: string): FieldValue | null {
  const single = linesOf(raw);
  if (single.length === 1) {
    const line = parseOneLinePostal(single[0] ?? "");
    if (line) return line;
  }
  const record: Record<string, string> = {};
  const streets: string[] = [];
  for (const line of single.length > 0 ? single : linesOf(raw)) {
    if (COUNTRY.test(line)) {
      record.country = normalizeCountry(line);
      continue;
    }
    const city = CITY_LINE.exec(line) ?? CITY_LINE_BARE.exec(line);
    if (city && record.city === undefined) {
      record.city = titleCaseName(city[1] ?? "");
      record.state = (city[2] ?? "").toUpperCase();
      record.postalCode = city[3] ?? "";
      continue;
    }
    if (UNIT.test(line)) {
      record.street2 = line;
      continue;
    }
    streets.push(line);
  }
  if (streets[0]) record.street1 = streets[0];
  if (streets[1] && record.street2 === undefined) record.street2 = streets[1];
  return recordParts(record);
}

function parseOneLinePostal(line: string): Record<string, string> | null {
  const match = POSTAL_LINE.exec(line);
  if (!match) return null;
  return recordParts({
    street1: collapseSpace(match[1] ?? ""),
    city: titleCaseName(match[2] ?? ""),
    state: (match[3] ?? "").toUpperCase(),
    postalCode: match[4] ?? "",
  });
}

function normalizeCountry(value: string): string {
  const collapsed = collapseSpace(value).replace(/\.+/gu, "");
  if (/^[A-Za-z]{2,3}$/u.test(collapsed)) return collapsed.toUpperCase();
  return titleCaseName(collapsed);
}

function labelHits(
  lines: readonly string[],
  labels: readonly RegExp[],
  stop: readonly RegExp[],
  block: boolean,
): string[] {
  const found: string[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    const label = labels.find((pattern) => pattern.test(line));
    if (!label) continue;
    const match = label.exec(line);
    if (!match) continue;
    const rest = line
      .slice(match.index + match[0].length)
      .replace(/^[:\s\-#]+/u, "")
      .trim();
    if (!block) {
      if (rest !== "") found.push(rest);
      else {
        const next = lines[index + 1];
        if (next && !stop.some((pattern) => pattern.test(next)))
          found.push(next);
      }
      continue;
    }
    const chunks: string[] = [];
    if (rest !== "") chunks.push(rest);
    for (let cursor = index + 1; cursor < lines.length; cursor += 1) {
      const follow = lines[cursor] ?? "";
      if (stop.some((pattern) => pattern.test(follow))) break;
      chunks.push(follow);
    }
    if (chunks.length > 0) found.push(chunks.join("\n"));
  }
  return found;
}

function parsedValues(
  raws: readonly string[],
  parse: Rule["parse"],
): FieldValue[] {
  const values: FieldValue[] = [];
  for (const raw of raws) {
    const value = parse(raw);
    if (value !== null && hasContent(value)) values.push(value);
  }
  return values;
}

function applyRules(
  text: string,
  rules: readonly Rule[],
): ScanFillFieldCandidate[] {
  const lines = linesOf(text);
  const stop = rules.flatMap((rule) => rule.labels);
  const candidates: ScanFillFieldCandidate[] = [];
  for (const rule of rules) {
    const raws = labelHits(lines, rule.labels, stop, rule.block === true);
    const values = parsedValues(raws, rule.parse);
    if (values.length === 0) continue;
    if (rule.multiple === true) {
      const list = values.filter(
        (value): value is string => typeof value === "string",
      );
      const unique = uniqueStrings(list);
      if (unique.length === 0) continue;
      candidates.push({
        fieldId: rule.fieldId,
        value: unique,
        confidence: "low",
      });
      continue;
    }
    const first = values[0];
    if (first === undefined) continue;
    candidates.push({ fieldId: rule.fieldId, value: first, confidence: "low" });
  }
  return candidates;
}

function uniqueStrings(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of values) {
    const key = value.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(value);
  }
  return out;
}

function dedupe(
  candidates: readonly ScanFillFieldCandidate[],
): ScanFillFieldCandidate[] {
  const byId = new Map<string, ScanFillFieldCandidate>();
  for (const candidate of candidates) {
    const prior = byId.get(candidate.fieldId);
    if (!prior) {
      byId.set(candidate.fieldId, candidate);
      continue;
    }
    if (prior.confidence === "low" && candidate.confidence === "high") {
      byId.set(candidate.fieldId, candidate);
      continue;
    }
    if (
      Array.isArray(prior.value) &&
      Array.isArray(candidate.value) &&
      prior.confidence === candidate.confidence
    ) {
      byId.set(candidate.fieldId, {
        ...prior,
        value: uniqueStrings([...prior.value, ...candidate.value]),
      });
    }
  }
  return [...byId.values()];
}

function inOrder(
  typeId: string,
  candidates: readonly ScanFillFieldCandidate[],
): ScanFillFieldCandidate[] {
  const order = FIELD_ORDER[typeId] ?? [];
  const rank = new Map(order.map((fieldId, index) => [fieldId, index]));
  return dedupe(candidates).sort(
    (left, right) =>
      (rank.get(left.fieldId) ?? order.length) -
      (rank.get(right.fieldId) ?? order.length),
  );
}

/** A brand word or a colon still leaves a readable PAN above this share of digits. */
const PAN_DIGIT_RATIO = 0.75;

const LABELED_PAN =
  /^(?:card\s*number|card\s*no\.?|pan|number)\b[:\s#-]*(\d[\d \t.-]{11,})/iu;

function labeledPans(text: string): string[] {
  const found: string[] = [];
  for (const line of text.split(/\r?\n/u)) {
    const match = LABELED_PAN.exec(line.trim());
    const raw = match?.[1];
    if (!raw) continue;
    const digits = raw.replace(/\D/gu, "");
    if (digits.length >= 12 && digits.length <= 19) found.push(digits);
  }
  return found;
}

function digitRuns(text: string): string[] {
  const found: string[] = [];
  let fragments: string[] = [];
  // Every suffix of a split number, so a leading ZIP does not hide the PAN.
  const flushFragments = (): void => {
    for (let start = 0; start < fragments.length; start += 1) {
      let joined = "";
      for (let index = start; index < fragments.length; index += 1) {
        joined += fragments[index] ?? "";
        if (joined.length > 19) break;
        if (joined.length >= 12) found.push(joined);
      }
    }
    fragments = [];
  };
  for (const line of text.split(/\r?\n/u)) {
    const compact = line.replace(/[ \t.-]/gu, "");
    const digits = compact.replace(/\D/gu, "");
    const heavy =
      compact.length > 0 &&
      digits.length >= 4 &&
      digits.length / compact.length >= PAN_DIGIT_RATIO;
    if (!heavy) {
      flushFragments();
      continue;
    }
    // A ZIP on the same line makes a run longer than 19. Slide 12–19 windows
    // so a Luhn PAN inside it is still a candidate.
    if (digits.length > 19) {
      flushFragments();
      const slice = digits.slice(0, 19 + MAX_PAN_WINDOWS);
      let windows = 0;
      const pushWindows = (length: number): void => {
        for (
          let start = 0;
          start + length <= slice.length && windows < MAX_PAN_WINDOWS;
          start += 1
        ) {
          found.push(slice.slice(start, start + length));
          windows += 1;
        }
      };
      // Sixteen digits is the common PAN. Longest-first spends the window
      // budget on 19 and 18 before a 16-digit number inside a ~36 digit run
      // is ever tried.
      if (slice.length >= 16) pushWindows(16);
      for (
        let length = 19;
        length >= 12 && windows < MAX_PAN_WINDOWS;
        length -= 1
      ) {
        if (length === 16) continue;
        pushWindows(length);
      }
      continue;
    }
    if (digits.length >= 12) {
      flushFragments();
      if (digits.length > 16) {
        for (let start = 0; start + 16 <= digits.length; start += 1) {
          found.push(digits.slice(start, start + 16));
        }
      }
      if (digits.length >= 16) {
        // A 15-digit Amex PAN joined with same-line CVV digits or noise
        // forms this run. Every 16-digit window carries an extra digit and
        // fails the checksum, so the true PAN is only reachable as a
        // 15-digit window.
        for (let start = 0; start + 15 <= digits.length; start += 1) {
          found.push(digits.slice(start, start + 15));
        }
      }
      found.push(digits);
      continue;
    }
    fragments.push(digits);
  }
  flushFragments();
  return [...new Set([...found, ...labeledPans(text)])];
}

type PanHit = Readonly<{
  digits: string;
  confidence: ScanFillConfidence;
  brand: string;
}>;

/**
 * A 12–19 digit run. In a card scan, a failed checksum is still a candidate
 * at low confidence. Elsewhere only `bestItemFormat` === card (Luhn and a
 * known brand) is kept.
 */
function choosePan(text: string, inContext: boolean): PanHit | null {
  let best: PanHit | null = null;
  for (const digits of digitRuns(text)) {
    const detected = detectItemFormats(digits);
    const card = detected.find((match) => match.typeId === "card");
    const strongest = bestItemFormat(digits);
    if (!inContext && strongest?.typeId !== "card") continue;
    const checksumPass = cardChecksumValid(digits);
    // A bare Luhn pass is not enough: a 15-digit window cut out of a longer
    // run can checksum by chance. High confidence needs the card parser to
    // recognize the number too, so the true Amex PAN ranks above the windows
    // around it and a non-card window stays below the full run.
    const recognized = card !== undefined;
    const brand =
      checksumPass && card ? (stringField(card.values, "brand") ?? "") : "";
    const hit: PanHit = {
      digits,
      confidence: checksumPass && recognized ? "high" : "low",
      brand,
    };
    if (!best || panRank(hit) > panRank(best)) best = hit;
  }
  return best;
}

function panRank(hit: PanHit): number {
  const checksum = hit.confidence === "high" ? 100 : 0;
  const brand = hit.brand === "" ? 0 : 10;
  return checksum + brand + hit.digits.length;
}

function normalizeExpiry(
  monthRaw: string,
  yearRaw: string,
): { month: string; year: string } | null {
  if (!/^\d{1,2}$/u.test(monthRaw)) return null;
  const month = Number(monthRaw);
  if (month < 1 || month > 12) return null;
  if (!/^\d{2}$/u.test(yearRaw) && !/^\d{4}$/u.test(yearRaw)) return null;
  const year =
    yearRaw.length === 2
      ? String(twoDigitYear(Number(yearRaw), "span"))
      : yearRaw;
  return {
    month: String(month).padStart(2, "0"),
    year,
  };
}

function findExpiry(text: string): { month: string; year: string } | null {
  const stripped = text.replace(new RegExp(FULL_DATE.source, "gu"), " ");
  const labeled = EXPIRY.exec(stripped);
  if (labeled) {
    const expiry = normalizeExpiry(labeled[1] ?? "", labeled[2] ?? "");
    if (expiry) return expiry;
  }
  for (const line of linesOf(stripped)) {
    const bare = /^(\d{1,2})\s*[/-]\s*(\d{2}|\d{4})$/u.exec(line);
    if (!bare) continue;
    const expiry = normalizeExpiry(bare[1] ?? "", bare[2] ?? "");
    if (expiry) return expiry;
  }
  return null;
}

function findCardholder(lines: readonly string[]): string | null {
  const labels = [/^(?:card\s*holder|cardholder|name\s+on\s+card|name)\b/iu];
  for (const raw of labelHits(lines, labels, labels, false)) {
    const named = nameString(raw);
    if (named) return named;
  }
  for (const line of lines) {
    if (labels.some((label) => label.test(line))) continue;
    const named = nameString(line);
    if (named) return named;
  }
  return null;
}

function mapCard(text: string, inContext: boolean): ScanFillFieldCandidate[] {
  const candidates: ScanFillFieldCandidate[] = [];
  const pan = choosePan(text, inContext);
  if (pan) {
    candidates.push({
      fieldId: "number",
      value: pan.digits,
      confidence: pan.confidence,
    });
    if (pan.brand !== "") {
      candidates.push({
        fieldId: "brand",
        value: pan.brand,
        confidence: "high",
      });
    }
  }
  if (!inContext) return inOrder("card", candidates);
  const expiry = findExpiry(text);
  if (expiry) {
    candidates.push(
      { fieldId: "expMonth", value: expiry.month, confidence: "low" },
      { fieldId: "expYear", value: expiry.year, confidence: "low" },
    );
  }
  const holder = findCardholder(linesOf(text));
  if (holder) {
    candidates.push({
      fieldId: "cardholder",
      value: holder,
      confidence: "low",
    });
  }
  const code = SECURITY_CODE.exec(text);
  if (code?.[1]) {
    candidates.push({ fieldId: "code", value: code[1], confidence: "low" });
  }
  return inOrder("card", candidates);
}

function ibanToken(line: string): string | null {
  const compact = line.replace(/[^A-Za-z0-9]/gu, "").toUpperCase();
  const match = /^(?:IBAN)?([A-Z]{2}\d{2}[A-Z0-9]{11,30})$/u.exec(compact);
  return match?.[1] ?? null;
}

function labeledRouting(line: string): string | null {
  const labeled = /^(?:routing(?:\s*number)?|aba|rtn)\b[:\s-]*(\d{9})$/iu.exec(
    collapseSpace(line),
  );
  return labeled?.[1] ?? null;
}

function bareRouting(line: string): string | null {
  const compact = line.replace(/[\s-]/gu, "");
  if (/^\d{9}$/u.test(compact)) return compact;
  return null;
}

type BankHit = Readonly<{ value: string; confidence: ScanFillConfidence }>;

function bankHit(
  token: string,
  field: "iban" | "routingNumber",
  inContext: boolean,
): BankHit | null {
  const best = bestItemFormat(token);
  const detected = detectItemFormats(token).find(
    (match) => match.typeId === "bank-account",
  );
  if (best?.typeId === "bank-account" && detected) {
    const value = stringField(detected.values, field);
    if (value) return { value, confidence: "high" };
  }
  if (!inContext) return null;
  return { value: token, confidence: "low" };
}

function firstBankHit(
  text: string,
  tokenOf: (line: string) => string | null,
  field: "iban" | "routingNumber",
  inContext: boolean,
): BankHit | null {
  let low: BankHit | null = null;
  for (const line of linesOf(text)) {
    const token = tokenOf(line);
    if (!token) continue;
    const hit = bankHit(token, field, inContext);
    if (!hit) continue;
    if (hit.confidence === "high") return hit;
    low ??= hit;
  }
  return low;
}

function mapBank(text: string, inContext: boolean): ScanFillFieldCandidate[] {
  const candidates: ScanFillFieldCandidate[] = [];
  const iban = firstBankHit(text, ibanToken, "iban", inContext);
  if (iban) {
    candidates.push({
      fieldId: "iban",
      value: iban.value,
      confidence: iban.confidence,
    });
  }
  // A labeled routing line beats any bare 9-digit line (SSN, ZIP+4), even
  // when the bare line is a high-confidence ABA and the label is only low.
  const routing =
    firstBankHit(text, labeledRouting, "routingNumber", inContext) ??
    firstBankHit(text, bareRouting, "routingNumber", inContext);
  if (routing) {
    candidates.push({
      fieldId: "routingNumber",
      value: routing.value,
      confidence: routing.confidence,
    });
  }
  if (!inContext) return inOrder("bank-account", candidates);
  const ruled = applyRules(text, BANK_RULES).filter((candidate) => {
    if (
      candidate.fieldId !== "accountNumber" ||
      typeof candidate.value !== "string"
    ) {
      return true;
    }
    // A domestic account number is often the digit run inside the IBAN.
    // Drop it only when it is the routing number itself.
    return !(routing && candidate.value === routing.value);
  });
  return inOrder("bank-account", [...candidates, ...ruled]);
}

function emailsIn(text: string): string[] {
  const found: string[] = [];
  for (const line of linesOf(text)) {
    for (const token of [line, ...line.split(" ")]) {
      const match = detectItemFormats(token).find(
        (item) => item.typeId === "email-account",
      );
      const address = match ? stringField(match.values, "address") : null;
      if (address) found.push(address);
    }
  }
  return uniqueStrings(found);
}

function mapContact(text: string): ScanFillFieldCandidate[] {
  const emails = emailsIn(text);
  const seeded: ScanFillFieldCandidate[] =
    emails.length > 0
      ? [{ fieldId: "emails", value: emails, confidence: "low" }]
      : [];
  return inOrder("contact", [...seeded, ...applyRules(text, CONTACT_RULES)]);
}

function mapAccount(text: string): ScanFillFieldCandidate[] {
  const labeled = applyRules(text, ACCOUNT_RULES);
  if (labeled.some((candidate) => candidate.fieldId === "username")) {
    return inOrder("account", labeled);
  }
  const email = emailsIn(text)[0];
  if (!email) return [];
  return [{ fieldId: "username", value: email, confidence: "low" }];
}

function mapAddress(text: string): ScanFillFieldCandidate[] {
  const ruled = applyRules(text, ADDRESS_RULES);
  if (ruled.some((candidate) => candidate.fieldId === "postal")) {
    return inOrder("address", ruled);
  }
  const lines = linesOf(text);
  const named = personRecord(lines[0] ?? "");
  const body = (named ? lines.slice(1) : lines).join("\n");
  const postal = parsePostal(body);
  const extra: ScanFillFieldCandidate[] = [];
  if (named && !ruled.some((candidate) => candidate.fieldId === "recipient")) {
    extra.push({ fieldId: "recipient", value: named, confidence: "low" });
  }
  if (postal)
    extra.push({ fieldId: "postal", value: postal, confidence: "low" });
  return inOrder("address", [...ruled, ...extra]);
}

function mapNote(text: string): ScanFillFieldCandidate[] {
  const notes = text.replace(/^\s+/u, "").replace(/\s+$/u, "");
  if (notes === "") return [];
  return [{ fieldId: "notes", value: notes, confidence: "low" }];
}

function mapLabeled(
  typeId: string,
  text: string,
  rules: readonly Rule[],
): ScanFillFieldCandidate[] {
  return inOrder(typeId, applyRules(text, rules));
}

function mapType(typeId: string, text: string): ScanFillFieldCandidate[] {
  switch (typeId) {
    case "card":
      return mapCard(text, true);
    case "bank-account":
      return mapBank(text, true);
    case "health-insurance":
      return mapLabeled(typeId, text, HEALTH_RULES);
    case "membership":
      return mapLabeled(typeId, text, MEMBERSHIP_RULES);
    case "contact":
      return mapContact(text);
    case "address":
      return mapAddress(text);
    case "account":
      return mapAccount(text);
    case "note":
      return mapNote(text);
    default:
      return [];
  }
}

function mapDetected(text: string): ScanFillFieldCandidate[] {
  return [...mapCard(text, false), ...mapBank(text, false)];
}

/**
 * `null` means the scan named a type this table does not fill (an MRZ or
 * barcode type). `undefined` means no type was named, so only checksummed
 * formats are returned.
 */
function resolveTypeId(context: ScanFillMapContext): string | null | undefined {
  if (context.typeId) {
    return HEURISTIC_TYPES.has(context.typeId) ? context.typeId : null;
  }
  if (context.kind && NATIVE_KIND[context.kind])
    return NATIVE_KIND[context.kind];
  if (context.fieldId) return FIELD_OWNER[context.fieldId] ?? null;
  return undefined;
}

/** Field candidates for one OCR string. Structured MRZ and PDF417 stay separate. */
export function mapOcrFields(
  text: string,
  context: ScanFillMapContext = {},
): readonly ScanFillFieldCandidate[] {
  const source = text.length > MAX_CHARS ? text.slice(0, MAX_CHARS) : text;
  if (source.trim() === "") return [];
  const typeId = resolveTypeId(context);
  if (typeId === null) return [];
  const mapped =
    typeId === undefined ? mapDetected(source) : mapType(typeId, source);
  if (!context.fieldId) return mapped;
  return mapped.filter((candidate) => candidate.fieldId === context.fieldId);
}
