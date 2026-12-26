/**
 * PDF417 barcodes on US driving licences (AAMVA DL/ID).
 *
 * The payload parser is local. The reader is the ZXing WASM build, loaded on
 * first decode from the packaged file or the bundled asset — never a CDN.
 * Canvas pixels are preferred; a host without a canvas decodes the image
 * bytes directly so a CLI can fill the same fields.
 */

import type { FieldValue, FieldValues } from "@opensesame/vault-item-types";
import readerWasmUrl from "zxing-wasm/reader/zxing_reader.wasm?url";
import { readImageHeaderSize } from "./image-prep.js";
import type { ScanFillConfidence, ScanFillFieldCandidate } from "./types.js";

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
const MAX_PIXELS = 16_000_000;

/**
 * AAMVA issuer identification numbers.
 * Abbreviations are the jurisdiction codes from the AAMVA IIN list.
 * Colorado is `CO` (the published table cell `GM` is Guam's code).
 */
const ISSUERS: ReadonlyArray<readonly [string, string, "US" | "CA" | "MX"]> = [
  ["604426", "PE", "CA"],
  ["604427", "AS", "US"],
  ["604428", "QC", "CA"],
  ["604429", "YT", "CA"],
  ["604430", "MP", "US"],
  ["604431", "PR", "US"],
  ["604432", "AB", "CA"],
  ["604433", "NU", "CA"],
  ["604434", "NT", "CA"],
  ["636000", "VA", "US"],
  ["636001", "NY", "US"],
  ["636002", "MA", "US"],
  ["636003", "MD", "US"],
  ["636004", "NC", "US"],
  ["636005", "SC", "US"],
  ["636006", "CT", "US"],
  ["636007", "LA", "US"],
  ["636008", "MT", "US"],
  ["636009", "NM", "US"],
  ["636010", "FL", "US"],
  ["636011", "DE", "US"],
  ["636012", "ON", "CA"],
  ["636013", "NS", "CA"],
  ["636014", "CA", "US"],
  ["636015", "TX", "US"],
  ["636016", "NF", "CA"],
  ["636017", "NB", "CA"],
  ["636018", "IA", "US"],
  ["636019", "GU", "US"],
  ["636020", "CO", "US"],
  ["636021", "AR", "US"],
  ["636022", "KS", "US"],
  ["636023", "OH", "US"],
  ["636024", "VT", "US"],
  ["636025", "PA", "US"],
  ["636026", "AZ", "US"],
  ["636027", "", "US"],
  ["636028", "BC", "CA"],
  ["636029", "OR", "US"],
  ["636030", "MO", "US"],
  ["636031", "WI", "US"],
  ["636032", "MI", "US"],
  ["636033", "AL", "US"],
  ["636034", "ND", "US"],
  ["636035", "IL", "US"],
  ["636036", "NJ", "US"],
  ["636037", "IN", "US"],
  ["636038", "MN", "US"],
  ["636039", "NH", "US"],
  ["636040", "UT", "US"],
  ["636041", "ME", "US"],
  ["636042", "SD", "US"],
  ["636043", "DC", "US"],
  ["636044", "SK", "CA"],
  ["636045", "WA", "US"],
  ["636046", "KY", "US"],
  ["636047", "HI", "US"],
  ["636048", "MB", "CA"],
  ["636049", "NV", "US"],
  ["636050", "ID", "US"],
  ["636051", "MS", "US"],
  ["636052", "RI", "US"],
  ["636053", "TN", "US"],
  ["636054", "NE", "US"],
  ["636055", "GA", "US"],
  ["636056", "CU", "MX"],
  ["636057", "HL", "MX"],
  ["636058", "OK", "US"],
  ["636059", "AK", "US"],
  ["636060", "WY", "US"],
  ["636061", "WV", "US"],
  ["636062", "VI", "US"],
];

type Issuer = { readonly region: string; readonly country: "US" | "CA" | "MX" };

const ISSUER_BY_IIN: ReadonlyMap<string, Issuer> = new Map(
  ISSUERS.map(([iin, region, country]) => [iin, { region, country }]),
);

type Header = {
  readonly separator: string;
  readonly iin: string;
  readonly subfiles: readonly Subfile[];
};

type Subfile = {
  readonly type: string;
  readonly offset: number;
  readonly length: number;
};

type Raster =
  | { readonly kind: "pixels"; readonly image: ImageData }
  | { readonly kind: "absent" }
  | { readonly kind: "unreadable" }
  | { readonly kind: "oversize" };

type CanvasHost = {
  document?: {
    createElement: (tag: "canvas") => HTMLCanvasElement;
  };
  createImageBitmap?: (blob: Blob) => Promise<ImageBitmap>;
  Image?: new () => HTMLImageElement;
};

type NodeFs = {
  readFileSync: (path: string) => Uint8Array;
};

type ReadHit = {
  readonly format?: string;
  readonly isValid?: boolean;
  readonly text?: string;
  readonly bytes?: Uint8Array;
};

/** Plain keeps the AAMVA separators; bytes are preferred when the reader has them. */
type Pdf417ReadOptions = {
  formats: ["PDF417"];
  tryHarder: true;
  tryRotate: true;
  textMode: "Plain";
};

type Pdf417Reader = {
  readBarcodes: (
    input: Blob | ImageData,
    options: Pdf417ReadOptions,
  ) => Promise<readonly ReadHit[]>;
};

let readerTask: Promise<Pdf417Reader | null> | null = null;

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

function parseHeader(payload: string): Header | null {
  if (!payload.startsWith("@") || payload.length < 31) return null;
  const separator = payload[1] ?? "";
  if (separator === "") return null;
  const fileType = payload.slice(4, 9);
  if (!FILE_TYPE.test(fileType)) return null;
  const iin = payload.slice(9, 15);
  const version = payload.slice(15, 17);
  const countRaw = payload.slice(19, 21);
  if (!/^\d{6}$/u.test(iin) || !/^\d{2}$/u.test(version)) return null;
  if (!/^\d{2}$/u.test(countRaw)) return null;
  const count = Number(countRaw);
  if (count < 1 || count > 8) return null;
  const subfiles: Subfile[] = [];
  let cursor = 21;
  for (let index = 0; index < count; index += 1) {
    if (cursor + 10 > payload.length) return null;
    const type = payload.slice(cursor, cursor + 2);
    const offsetRaw = payload.slice(cursor + 2, cursor + 6);
    const lengthRaw = payload.slice(cursor + 6, cursor + 10);
    if (!/^[A-Z0-9]{2}$/u.test(type)) return null;
    if (!/^\d{4}$/u.test(offsetRaw) || !/^\d{4}$/u.test(lengthRaw)) return null;
    const offset = Number(offsetRaw);
    const length = Number(lengthRaw);
    if (length <= 0) return null;
    subfiles.push({ type, offset, length });
    cursor += 10;
  }
  return { separator, iin, subfiles };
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

function blank(value: string | undefined): string {
  if (!value) return "";
  const trimmed = value.replace(/\s+/gu, " ").trim();
  const upper = trimmed.toUpperCase();
  if (
    trimmed === "" ||
    upper === "NONE" ||
    upper === "UNAVL" ||
    upper === "UNAVAILABLE" ||
    upper === "UNKNOWN"
  ) {
    return "";
  }
  return trimmed;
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
  return (
    elements.has("DAQ") ||
    elements.has("DCS") ||
    elements.has("DAC") ||
    elements.has("DAA") ||
    elements.has("DBB")
  );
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
  switch ((raw ?? "").trim().toUpperCase()) {
    case "US":
    case "USA":
      return "US";
    case "CA":
    case "CAN":
      return "CA";
    case "MX":
    case "MEX":
      return "MX";
    default:
      return null;
  }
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

type GivenName = {
  readonly first: string;
  readonly middle: string;
};

type ParsedName = {
  readonly first: string;
  readonly middle: string;
  readonly last: string;
};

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

function fieldsFrom(
  elements: ReadonlyMap<string, string>,
  iin: string,
): FieldValues | null {
  const issuer = ISSUER_BY_IIN.get(iin);
  const country = countryCode(elements.get("DCG")) ?? issuer?.country ?? "";
  const region = jurisdictionCode(elements.get("DAJ")) || issuer?.region || "";
  const values: Record<string, FieldValue> = {};
  if (country) values.issuingCountry = country;
  const licenseNumber = blank(elements.get("DAQ"));
  if (licenseNumber) values.licenseNumber = licenseNumber;
  if (region) values.issuingRegion = region;
  const issuedAt = isoDate(elements.get("DBD"));
  const expiresAt = isoDate(elements.get("DBA"));
  const dateOfBirth = isoDate(elements.get("DBB"));
  if (issuedAt) values.issuedAt = issuedAt;
  if (expiresAt) values.expiresAt = expiresAt;
  if (dateOfBirth) values.dateOfBirth = dateOfBirth;
  const categories = categoriesOf(elements.get("DCA"));
  if (categories.length > 0) values.categories = categories;
  const restrictions = blank(elements.get("DCB"));
  if (restrictions) values.restrictions = restrictions;
  const fullName = personName(elements);
  if (fullName) values.fullName = fullName;
  const address = addressOf(elements, region, country);
  if (address) values.address = address;
  if (!licenseNumber && !fullName) return null;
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

function canvasHost(): CanvasHost {
  // SAFETY: the runtime global is the browser host. Callers guard each canvas API before use.
  return globalThis as CanvasHost;
}

function nodeFs(): NodeFs | null {
  // SAFETY: Node's runtime contract exposes process.getBuiltinModule; a browser host leaves it unset.
  const host = globalThis as {
    process?: { getBuiltinModule?: (name: string) => NodeFs };
  };
  const fs = host.process?.getBuiltinModule?.("node:fs");
  if (!fs?.readFileSync) return null;
  return fs;
}

function localPath(url: string): string | null {
  if (url.startsWith("/@fs/"))
    return decodeURIComponent(url.slice("/@fs".length));
  if (!url.startsWith("file:")) return null;
  try {
    const pathname = decodeURIComponent(new URL(url).pathname);
    return /^\/[A-Za-z]:\//u.test(pathname) ? pathname.slice(1) : pathname;
  } catch {
    return null;
  }
}

function readLocal(url: string): Uint8Array | null {
  const path = localPath(url);
  const fs = path === null ? null : nodeFs();
  if (path === null || fs === null) return null;
  try {
    const bytes = new Uint8Array(fs.readFileSync(path));
    return bytes.byteLength < 4 ? null : bytes;
  } catch {
    return null;
  }
}

function packageWasmHref(): string {
  const resolve = import.meta.resolve;
  if (!resolve) return "";
  try {
    return resolve("zxing-wasm/reader/zxing_reader.wasm");
  } catch {
    return "";
  }
}

/**
 * True when `url` must not be fetched: a scheme, a protocol-relative URL,
 * a backslash, or whitespace that hides one. Same-origin relative paths,
 * including Vite `/@fs/`, may still be fetched.
 */
export function wasmUrlLeavesOrigin(url: string): boolean {
  let stripped = "";
  for (const char of url) {
    const code = char.charCodeAt(0);
    if (code <= 0x20 || code === 0x7f) continue;
    stripped += char;
  }
  if (stripped === "" || stripped.includes("\\") || stripped.includes("//")) {
    return true;
  }
  if (/^[a-z][a-z0-9+.-]*:/iu.test(stripped)) return true;
  try {
    return new URL(stripped, "https://scan-fill.invalid").origin !==
      "https://scan-fill.invalid";
  } catch {
    return true;
  }
}

async function readerWasmBytes(): Promise<Uint8Array | null> {
  const local = readLocal(readerWasmUrl) ?? readLocal(packageWasmHref());
  if (local) return local;
  if (wasmUrlLeavesOrigin(readerWasmUrl)) return null;
  try {
    const response = await fetch(readerWasmUrl, { redirect: "manual" });
    if (!response.ok || response.type === "opaqueredirect" || response.redirected) {
      return null;
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    return bytes.byteLength < 4 ? null : bytes;
  } catch {
    return null;
  }
}

function arrayBufferOf(bytes: Uint8Array): ArrayBuffer {
  const copy = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(copy).set(bytes);
  return copy;
}

/** Latin-1: AAMVA PDF417 is bytes, including the declared separators. */
function latin1(bytes: Uint8Array): string {
  let out = "";
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) {
    const slice = bytes.subarray(index, index + chunk);
    out += String.fromCharCode(...slice);
  }
  return out;
}

function payloadOf(hit: ReadHit): string {
  const bytes = hit.bytes;
  if (bytes && bytes.length > 0) return latin1(bytes);
  return hit.text ?? "";
}

async function loadReader(): Promise<Pdf417Reader | null> {
  const bytes = await readerWasmBytes();
  if (!bytes) return null;
  const imported = await import("zxing-wasm/reader");
  await imported.prepareZXingModule({
    overrides: { wasmBinary: arrayBufferOf(bytes) },
    fireImmediately: true,
  });
  return {
    readBarcodes: (input, options) =>
      imported.readBarcodes(input, {
        formats: [options.formats[0]],
        tryHarder: options.tryHarder,
        tryRotate: options.tryRotate,
        textMode: options.textMode,
      }),
  };
}

function reader(): Promise<Pdf417Reader | null> {
  if (readerTask) return readerTask;
  const task = loadReader()
    .then((loaded) => {
      if (!loaded) readerTask = null;
      return loaded;
    })
    .catch(() => {
      readerTask = null;
      return null;
    });
  readerTask = task;
  return task;
}

/** Start the wasm fetch before a scan guard blocks same-origin loads. */
export function ensurePdf417Reader(): Promise<void> {
  return reader().then(() => undefined);
}

async function readPdf417(input: Blob | ImageData): Promise<string | null> {
  const decoded = await reader();
  if (!decoded) return null;
  const hits = await decoded.readBarcodes(input, {
    formats: ["PDF417"],
    tryHarder: true,
    tryRotate: true,
    textMode: "Plain",
  });
  for (const hit of hits) {
    if (hit.format !== "PDF417" || hit.isValid === false) continue;
    const text = payloadOf(hit);
    if (text.trim() !== "") return text;
  }
  return null;
}

function closeBitmap(bitmap: ImageBitmap): void {
  bitmap.close();
}

function readPixels(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
): ImageData | null {
  const read = ctx.getImageData;
  if (!read) return null;
  try {
    return read.call(ctx, 0, 0, width, height);
  } catch {
    return null;
  }
}

function withinLimit(width: number, height: number): boolean {
  if (!(width > 0) || !(height > 0)) return false;
  if (width > MAX_PIXELS || height > MAX_PIXELS) return false;
  return width * height <= MAX_PIXELS;
}

async function readHeaderSize(
  blob: Blob,
): Promise<{ width: number; height: number } | null> {
  const headLength = Math.min(blob.size, 8 * 1024 * 1024);
  if (headLength < 24) return null;
  try {
    const bytes = new Uint8Array(await blob.slice(0, headLength).arrayBuffer());
    return readImageHeaderSize(bytes);
  } catch {
    return null;
  }
}

/** PNG/JPEG frames whose header already exceeds the cap are not decoded. */
async function headerOverLimit(blob: Blob): Promise<boolean> {
  const size = await readHeaderSize(blob);
  if (size === null) return false;
  return !withinLimit(size.width, size.height);
}

/**
 * True only when a PNG or JPEG header was read and the frame is inside the
 * cap. An unknown format is not within the cap: wasm must not see it.
 */
async function headerWithinLimit(blob: Blob): Promise<boolean> {
  const size = await readHeaderSize(blob);
  if (size === null) return false;
  return withinLimit(size.width, size.height);
}

async function rasterize(blob: Blob): Promise<Raster> {
  if (await headerOverLimit(blob)) return { kind: "oversize" };
  const host = canvasHost();
  const create = host.createImageBitmap;
  const documentHost = host.document;
  if (!documentHost?.createElement && !create) return { kind: "absent" };
  try {
    if (create && documentHost?.createElement) {
      const bitmap = await create(blob);
      try {
        if (!withinLimit(bitmap.width, bitmap.height)) {
          return { kind: "oversize" };
        }
        const canvas = documentHost.createElement("canvas");
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        const ctx = canvas.getContext("2d");
        if (!ctx) return { kind: "unreadable" };
        ctx.drawImage(bitmap, 0, 0, bitmap.width, bitmap.height);
        const image = readPixels(ctx, bitmap.width, bitmap.height);
        return image ? { kind: "pixels", image } : { kind: "unreadable" };
      } finally {
        closeBitmap(bitmap);
      }
    }
    const ImageHost = host.Image;
    if (!documentHost?.createElement || !ImageHost)
      return { kind: "unreadable" };
    const url = URL.createObjectURL(blob);
    try {
      const image = new ImageHost();
      const loaded = await new Promise<boolean>((resolve) => {
        image.onload = () => resolve(true);
        image.onerror = () => resolve(false);
        image.src = url;
      });
      if (!loaded) return { kind: "unreadable" };
      if (!withinLimit(image.naturalWidth, image.naturalHeight)) {
        return { kind: "oversize" };
      }
      const canvas = documentHost.createElement("canvas");
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const ctx = canvas.getContext("2d");
      if (!ctx) return { kind: "unreadable" };
      ctx.drawImage(image, 0, 0, image.naturalWidth, image.naturalHeight);
      const pixels = readPixels(ctx, image.naturalWidth, image.naturalHeight);
      return pixels
        ? { kind: "pixels", image: pixels }
        : { kind: "unreadable" };
    } finally {
      URL.revokeObjectURL(url);
    }
  } catch {
    return { kind: "unreadable" };
  }
}

/**
 * Read a PDF417 barcode from `blob`.
 * Returns the barcode text, or null when the image has no PDF417.
 */
export async function decodePdf417FromImage(
  blob: Blob,
): Promise<string | null> {
  if (blob.size === 0) return null;
  try {
    const raster = await rasterize(blob);
    // An oversize raster must not fall through to a wasm read of the blob.
    if (raster.kind === "oversize") return null;
    if (raster.kind === "pixels") {
      const fromPixels = await readPdf417(raster.image);
      if (fromPixels !== null) return fromPixels;
      if (!(await headerWithinLimit(blob))) return null;
      return await readPdf417(blob);
    }
    // No canvas, or pixels that could not be read: wasm may still read the
    // blob, but only when the header proves the frame is inside the pixel
    // cap. An unknown or oversize image never enters wasm.
    if (raster.kind === "absent" || raster.kind === "unreadable") {
      if (!(await headerWithinLimit(blob))) return null;
      return await readPdf417(blob);
    }
    return null;
  } catch {
    return null;
  }
}

/** Driving-licence candidates from a PDF417 payload, when it is AAMVA. */
export function aamvaCandidatesFromText(
  payload: string,
): readonly ScanFillFieldCandidate[] | null {
  const values = parseAamva(payload);
  if (!values) return null;
  return mapAamvaFields(values, "high");
}
