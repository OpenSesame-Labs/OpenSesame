/**
 * AAMVA DL/ID barcode payloads (the PDF417 on a North American driving
 * licence) become driving-licence field candidates. Parsing is local and
 * pure; `barcode.ts` reads the barcode itself.
 */

import type { FieldValue, FieldValues } from "@opensesame/vault-item-types";

export type ScanFillConfidence = "high" | "low";

export type ScanFillFieldCandidate = Readonly<{
  fieldId: string;
  value: FieldValue;
  confidence: ScanFillConfidence;
}>;

/** Pack field order: licence section, then holder. */
const FIELD_ORDER = [
  "licenseNumber",
  "issuingCountry",
  "issuingRegion",
  "issuedAt",
  "expiresAt",
  "categories",
  "restrictions",
  "fullName",
  "dateOfBirth",
  "address",
] as const;

const ELEMENT = /^[A-Z]{3}/u;
const FILE_TYPE = /^(?:ANSI |AAMVA)/u;

/**
 * AAMVA issuer identification numbers.
 * Abbreviations are the jurisdiction codes from the AAMVA IIN list.
 * Colorado is `CO` (the published table cell `GM` is Guam's code).
 */
const ISSUERS = `
604426PECA 604427ASUS 604428QCCA 604429YTCA 604430MPUS 604431PRUS
604432ABCA 604433NUCA 604434NTCA 636000VAUS 636001NYUS 636002MAUS
636003MDUS 636004NCUS 636005SCUS 636006CTUS 636007LAUS 636008MTUS
636009NMUS 636010FLUS 636011DEUS 636012ONCA 636013NSCA 636014CAUS
636015TXUS 636016NFCA 636017NBCA 636018IAUS 636019GUUS 636020COUS
636021ARUS 636022KSUS 636023OHUS 636024VTUS 636025PAUS 636026AZUS
636028BCCA 636029ORUS 636030MOUS 636031WIUS 636032MIUS 636033ALUS
636034NDUS 636035ILUS 636036NJUS 636037INUS 636038MNUS 636039NHUS
636040UTUS 636041MEUS 636042SDUS 636043DCUS 636044SKCA 636045WAUS
636046KYUS 636047HIUS 636048MBCA 636049NVUS 636050IDUS 636051MSUS
636052RIUS 636053TNUS 636054NEUS 636055GAUS 636056CUMX 636057HLMX
636058OKUS 636059AKUS 636060WYUS 636061WVUS 636062VIUS
`;

const COUNTRIES: ReadonlyMap<string, "US" | "CA" | "MX"> = new Map([
  ["US", "US"],
  ["USA", "US"],
  ["CA", "CA"],
  ["CAN", "CA"],
  ["MX", "MX"],
  ["MEX", "MX"],
]);

type Issuer = { readonly region: string; readonly country: "US" | "CA" | "MX" };

/** Each entry is the six-digit IIN, the jurisdiction, then the country. */
const ISSUER_BY_IIN: ReadonlyMap<string, Issuer> = new Map(
  ISSUERS.split(/\s+/u)
    .filter((entry) => /^\d{6}[A-Z]{2}(?:US|CA|MX)$/u.test(entry))
    .map((entry) => [
      entry.slice(0, 6),
      {
        region: entry.slice(6, 8),
        country: countryCode(entry.slice(8)) ?? "US",
      },
    ]),
);

type Subfile = Readonly<{ type: string; offset: number; length: number }>;
type Header = Readonly<{
  separator: string;
  iin: string;
  subfiles: readonly Subfile[];
}>;

function tagOf(value: FieldValue): string {
  return Object.prototype.toString.call(value);
}

function isText(value: FieldValue): value is string {
  return tagOf(value) === "[object String]";
}

function hasContent(value: FieldValue): boolean {
  if (isText(value)) return value.trim() !== "";
  if (Array.isArray(value)) return value.some((item) => item.trim() !== "");
  return Object.values(value).some((item) => item.trim() !== "");
}

/** Field candidates in driving-licence pack order. Barcode reads are high confidence. */
export function mapAamvaFields(
  values: FieldValues,
  confidence: ScanFillConfidence,
): ScanFillFieldCandidate[] {
  const candidates: ScanFillFieldCandidate[] = [];
  for (const fieldId of FIELD_ORDER) {
    const value = values[fieldId];
    if (value === undefined || !hasContent(value)) continue;
    candidates.push({ fieldId, value, confidence });
  }
  return candidates;
}

function startOf(payload: string): string {
  const trimmed = payload.replace(/^\uFEFF/u, "");
  const at = trimmed.indexOf("@");
  if (at < 0 || at > 24) return trimmed;
  const header = trimmed.slice(at);
  if (header.length > 9 && FILE_TYPE.test(header.slice(4, 9))) return header;
  return trimmed;
}

/** `@`, the data element separator, two more separators, then the file header. */
const HEADER =
  /^@([\s\S])[\s\S]{2}(?:ANSI |AAMVA)(\d{6})\d{2}[\s\S]{2}(\d{2})/u;
const DIRECTORY_ENTRY = /^([A-Z0-9]{2})(\d{4})(\d{4})$/u;

function readDirectory(payload: string, count: number): Subfile[] | null {
  const subfiles: Subfile[] = [];
  for (let index = 0; index < count; index += 1) {
    const start = 21 + index * 10;
    const entry = DIRECTORY_ENTRY.exec(payload.slice(start, start + 10));
    if (!entry) return null;
    const [, type = "", offset = "", length = ""] = entry;
    if (Number(length) <= 0) return null;
    subfiles.push({ type, offset: Number(offset), length: Number(length) });
  }
  return subfiles;
}

function parseHeader(payload: string): Header | null {
  const header = payload.length < 31 ? null : HEADER.exec(payload);
  if (!header) return null;
  const [, separator = "", iin = "", countRaw = ""] = header;
  const count = Number(countRaw);
  if (count < 1 || count > 8) return null;
  const subfiles = readDirectory(payload, count);
  return subfiles ? { separator, iin, subfiles } : null;
}

function sliceSubfile(payload: string, subfile: Subfile): string | null {
  if (subfile.offset < 0 || subfile.offset + subfile.length > payload.length) {
    return null;
  }
  const body = payload.slice(subfile.offset, subfile.offset + subfile.length);
  // A real subfile begins with its two-character designator. A bad offset
  // that still overlaps later elements must not hide the scan fallback.
  if (!body.startsWith(subfile.type)) return null;
  return body;
}

/** Values an issuer writes when it has none to give. */
const PLACEHOLDERS = new Set(["", "NONE", "UNAVL", "UNAVAILABLE", "UNKNOWN"]);

function blank(value: string | undefined): string {
  if (!value) return "";
  const trimmed = value.replace(/\s+/gu, " ").trim();
  return PLACEHOLDERS.has(trimmed.toUpperCase()) ? "" : trimmed;
}

function elementsIn(
  body: string,
  separator: string,
): ReadonlyMap<string, string> {
  let data = body;
  if (data.startsWith("DL") || data.startsWith("ID")) data = data.slice(2);
  const out = new Map<string, string>();
  for (const part of data.split(separator)) {
    const cleaned = part.replace(/\r/gu, "").trim();
    if (!ELEMENT.test(cleaned) || cleaned.length < 4) continue;
    const code = cleaned.slice(0, 3);
    if (!/^[A-Z]{3}$/u.test(code) || out.has(code)) continue;
    const value = blank(cleaned.slice(3));
    if (value !== "") out.set(code, value);
  }
  return out;
}

function hasIdentity(elements: ReadonlyMap<string, string>): boolean {
  return ["DAQ", "DCS", "DAC", "DAA", "DBB"].some((code) => elements.has(code));
}

function scanBody(payload: string): string | null {
  const marker = payload.search(
    /(?:DL|ID)(?=DAQ|DCS|DAC|DAD|DBB|DBA|DAA|DCT)/u,
  );
  if (marker < 0) return null;
  const end = payload.indexOf("\r", marker);
  return payload.slice(marker, end < 0 ? payload.length : end + 1);
}

function isoDate(raw: string | undefined): string | null {
  const digits = (raw ?? "").replace(/\D/gu, "");
  if (digits.length !== 8) return null;
  return (
    calendarDate(digits.slice(0, 2), digits.slice(2, 4), digits.slice(4)) ??
    calendarDate(digits.slice(4, 6), digits.slice(6), digits.slice(0, 4))
  );
}

function calendarDate(month: string, day: string, year: string): string | null {
  const y = Number(year);
  const m = Number(month);
  const d = Number(day);
  if (y < 1900 || y > 2100) return null;
  const date = new Date(Date.UTC(y, m - 1, d));
  if (
    date.getUTCFullYear() !== y ||
    date.getUTCMonth() !== m - 1 ||
    date.getUTCDate() !== d
  ) {
    return null;
  }
  return `${year}-${month}-${day}`;
}

function countryCode(raw: string | undefined): "US" | "CA" | "MX" | null {
  return COUNTRIES.get((raw ?? "").trim().toUpperCase()) ?? null;
}

function jurisdictionCode(raw: string | undefined): string {
  const code = blank(raw).toUpperCase();
  return /^[A-Z]{2,3}$/u.test(code) ? code : "";
}

function postalCode(raw: string | undefined): string {
  const trimmed = (raw ?? "").trim();
  if (trimmed === "") return "";
  const compact = trimmed.replace(/\s+/gu, "").toUpperCase();
  if (/^[A-Z]\d[A-Z]\d[A-Z]\d$/u.test(compact)) {
    return `${compact.slice(0, 3)} ${compact.slice(3)}`;
  }
  if (!/^[\d\s-]+$/u.test(trimmed)) return blank(trimmed);
  const digits = trimmed.replace(/\D/gu, "");
  if (digits.length < 5) return "";
  const zip = digits.slice(0, 5);
  const plus4 = digits.slice(5, 9);
  if (plus4.length === 4 && plus4 !== "0000") return `${zip}-${plus4}`;
  return zip;
}

type GivenName = Readonly<{ first: string; middle: string }>;
type ParsedName = Readonly<{ first: string; middle: string; last: string }>;

function nameFromGiven(raw: string): GivenName {
  const cleaned = blank(raw);
  if (cleaned.includes(",")) {
    const [first = "", middle = ""] = cleaned.split(",");
    return { first: blank(first), middle: blank(middle) };
  }
  const words = cleaned.split(" ").filter((word) => word !== "");
  return {
    first: words[0] ?? "",
    middle: words.slice(1).join(" "),
  };
}

function nameFromFull(raw: string): ParsedName {
  const cleaned = blank(raw);
  const pieces = cleaned
    .split(",")
    .map((part) => blank(part))
    .filter((part) => part !== "");
  if (pieces.length >= 2) {
    const given = nameFromGiven(pieces.slice(1).join(","));
    const middle =
      pieces.length >= 3 ? pieces.slice(2).join(" ") : given.middle;
    return { last: pieces[0] ?? "", first: given.first, middle };
  }
  const words = cleaned.split(" ").filter((word) => word !== "");
  if (words.length >= 2) {
    return {
      first: words.slice(0, -1).join(" "),
      middle: "",
      last: words[words.length - 1] ?? "",
    };
  }
  return { first: "", middle: "", last: cleaned };
}

function personName(
  elements: ReadonlyMap<string, string>,
): Record<string, string> | null {
  const fallback = nameFromFull(elements.get("DAA") ?? "");
  const given = nameFromGiven(elements.get("DCT") ?? "");
  const name: Record<string, string> = {};
  const first = blank(elements.get("DAC")) || given.first || fallback.first;
  const middle = blank(elements.get("DAD")) || given.middle || fallback.middle;
  const last = blank(elements.get("DCS")) || fallback.last;
  if (first) name.first = first;
  if (middle) name.middle = middle;
  if (last) name.last = last;
  return Object.keys(name).length === 0 ? null : name;
}

function categoriesOf(raw: string | undefined): string[] {
  return blank(raw)
    .split(/[,;]/u)
    .map((part) => blank(part))
    .filter((part) => part !== "");
}

function addressOf(
  elements: ReadonlyMap<string, string>,
  region: string,
  country: string,
): Record<string, string> | null {
  const street1 = blank(elements.get("DAG"));
  const street2 = blank(elements.get("DAH"));
  const city = blank(elements.get("DAI"));
  const postal = postalCode(elements.get("DAK"));
  // State and country alone are the issuer, not a postal address.
  if (!street1 && !street2 && !city && !postal) return null;
  const address: Record<string, string> = {};
  if (street1) address.street1 = street1;
  if (street2) address.street2 = street2;
  if (city) address.city = city;
  if (region) address.state = region;
  if (postal) address.postalCode = postal;
  if (country) address.country = country;
  return address;
}

function present(value: FieldValue | null): value is FieldValue {
  if (value === null) return false;
  return Array.isArray(value) ? value.length > 0 : value !== "";
}

function fieldsFrom(
  elements: ReadonlyMap<string, string>,
  iin: string,
): FieldValues | null {
  const issuer = ISSUER_BY_IIN.get(iin);
  const country = countryCode(elements.get("DCG")) ?? issuer?.country ?? "";
  // The IIN names the issuing jurisdiction; DAJ is the holder's address state.
  const region = issuer?.region ?? "";
  const addressState = jurisdictionCode(elements.get("DAJ"));
  const licenseNumber = blank(elements.get("DAQ"));
  const fullName = personName(elements);
  if (!licenseNumber && !fullName) return null;
  const read: ReadonlyArray<readonly [string, FieldValue | null]> = [
    ["issuingCountry", country],
    ["licenseNumber", licenseNumber],
    ["issuingRegion", region],
    ["issuedAt", isoDate(elements.get("DBD"))],
    ["expiresAt", isoDate(elements.get("DBA"))],
    ["dateOfBirth", isoDate(elements.get("DBB"))],
    ["categories", categoriesOf(elements.get("DCA"))],
    ["restrictions", blank(elements.get("DCB"))],
    ["fullName", fullName],
    ["address", addressOf(elements, addressState, country)],
  ];
  const values: Record<string, FieldValue> = {};
  for (const [fieldId, value] of read) {
    if (present(value)) values[fieldId] = value;
  }
  return values;
}

/** Parse one AAMVA DL/ID barcode payload into driving-licence field values. */
export function parseAamva(payload: string): FieldValues | null {
  const text = startOf(payload);
  const header = parseHeader(text);
  if (!header) return null;
  const preferred =
    header.subfiles.find((subfile) => subfile.type === "DL") ??
    header.subfiles.find((subfile) => subfile.type === "ID");
  const sliced = preferred ? sliceSubfile(text, preferred) : null;
  let elements = sliced
    ? elementsIn(sliced, header.separator)
    : new Map<string, string>();
  if (!hasIdentity(elements)) {
    const scanned = scanBody(text);
    elements = scanned
      ? elementsIn(scanned, header.separator)
      : new Map<string, string>();
  }
  if (!hasIdentity(elements)) return null;
  return fieldsFrom(elements, header.iin);
}

/** Driving-licence candidates from a PDF417 payload, when it is AAMVA. */
export function aamvaCandidatesFromText(
  payload: string,
): readonly ScanFillFieldCandidate[] | null {
  const values = parseAamva(payload);
  if (!values) return null;
  return mapAamvaFields(values, "high");
}
