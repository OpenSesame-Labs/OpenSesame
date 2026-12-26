/**
 * The PDF417 barcode reader for scan to fill.
 *
 * The reader is the ZXing WebAssembly build. Its bytes come from the copy
 * bundled with the app (or the installed package under Node), never from the
 * CDN the library defaults to, and the image never leaves the device.
 * A frame larger than the pixel cap is never decoded.
 */

import readerWasmUrl from "zxing-wasm/reader/zxing_reader.wasm?url";

const MAX_PIXELS = 16_000_000;

type Size = Readonly<{ width: number; height: number }>;

type Raster =
  | Readonly<{ kind: "pixels"; image: ImageData }>
  | Readonly<{ kind: "absent" | "unreadable" | "oversize" }>;

type CanvasHost = {
  document?: { createElement: (tag: "canvas") => HTMLCanvasElement };
  createImageBitmap?: (source: Blob) => Promise<ImageBitmap>;
};

type NodeFs = { readFileSync: (path: string) => Uint8Array };

type ReadHit = Readonly<{
  format?: string;
  isValid?: boolean;
  text?: string;
  bytes?: Uint8Array;
}>;

type Pdf417Reader = (input: Blob | ImageData) => Promise<readonly ReadHit[]>;

let readerTask: Promise<Pdf417Reader | null> | null = null;

function isStartOfFrame(marker: number): boolean {
  return (
    marker >= 0xc0 &&
    marker <= 0xcf &&
    marker !== 0xc4 &&
    marker !== 0xc8 &&
    marker !== 0xcc
  );
}

function readPngSize(bytes: Uint8Array): Size | null {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length < 24) return null;
  if (signature.some((byte, index) => bytes[index] !== byte)) return null;
  if (String.fromCharCode(...bytes.subarray(12, 16)) !== "IHDR") return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

/** Markers that stand alone, with no length after them. */
function standalone(marker: number): boolean {
  return marker <= 0x01 || (marker >= 0xd0 && marker <= 0xd8);
}

/** A big-endian 16-bit value; zero past the end. */
function u16(bytes: Uint8Array, at: number): number {
  return at + 2 <= bytes.length
    ? ((bytes[at] ?? 0) << 8) | (bytes[at + 1] ?? 0)
    : 0;
}

function jpegFrame(bytes: Uint8Array, offset: number): Size | null {
  const height = u16(bytes, offset + 5);
  const width = u16(bytes, offset + 7);
  return width > 0 && height > 0 ? { width, height } : null;
}

/** Sensor size from a JPEG start-of-frame marker. */
function readJpegSize(bytes: Uint8Array): Size | null {
  if (u16(bytes, 0) !== 0xffd8) return null;
  let offset = 2;
  while (offset + 4 <= bytes.length && bytes[offset] === 0xff) {
    const marker = u16(bytes, offset) & 0xff;
    if (marker === 0xda || marker === 0xd9) return null;
    if (marker === 0xff || standalone(marker)) {
      offset += marker === 0xff ? 1 : 2;
      continue;
    }
    const size = u16(bytes, offset + 2);
    if (size < 2 || offset + 2 + size > bytes.length) return null;
    const frame = isStartOfFrame(marker) ? jpegFrame(bytes, offset) : null;
    if (frame) return frame;
    offset += 2 + size;
  }
  return null;
}

/** Width and height from a PNG or JPEG header; null for any other format. */
export function readImageHeaderSize(bytes: Uint8Array): Size | null {
  return readPngSize(bytes) ?? readJpegSize(bytes);
}

function withinLimit(width: number, height: number): boolean {
  if (!(width > 0) || !(height > 0)) return false;
  return width * height <= MAX_PIXELS;
}

async function headerSize(blob: Blob): Promise<Size | null> {
  const headLength = Math.min(blob.size, 8 * 1024 * 1024);
  if (headLength < 24) return null;
  try {
    const head = await blob.slice(0, headLength).arrayBuffer();
    return readImageHeaderSize(new Uint8Array(head));
  } catch {
    return null;
  }
}

function nodeFs(): NodeFs | null {
  // SAFETY: Node's runtime contract exposes process.getBuiltinModule; a browser host leaves it unset.
  const host = globalThis as {
    process?: { getBuiltinModule?: (name: string) => NodeFs };
  };
  const fs = host.process?.getBuiltinModule?.("node:fs");
  return fs?.readFileSync ? fs : null;
}

function localPath(url: string): string | null {
  if (url.startsWith("/@fs/")) {
    return decodeURIComponent(url.slice("/@fs".length));
  }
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

/** The installed package file under Node; empty in a browser bundle. */
function packageHref(specifier: string): string {
  try {
    return import.meta.resolve?.(specifier) ?? "";
  } catch {
    return "";
  }
}

/**
 * True when `url` must not be fetched: a scheme, a protocol-relative URL,
 * a backslash, or whitespace that hides one. Same-origin paths may be.
 */
export function wasmUrlLeavesOrigin(url: string): boolean {
  let stripped = "";
  for (const char of url) {
    const code = char.charCodeAt(0);
    if (code > 0x20 && code !== 0x7f) stripped += char;
  }
  if (stripped === "" || stripped.includes("\\") || stripped.includes("//")) {
    return true;
  }
  if (/^[a-z][a-z0-9+.-]*:/iu.test(stripped)) return true;
  try {
    const base = "https://scan-fill.invalid";
    return new URL(stripped, base).origin !== base;
  } catch {
    return true;
  }
}

/**
 * The bytes of a file bundled with this app: read from disk under Node, or
 * fetched from this origin with no redirect. Null for any other URL.
 */
async function bundledBytes(
  url: string,
  specifier: string,
): Promise<Uint8Array | null> {
  const local = readLocal(url) ?? readLocal(packageHref(specifier));
  if (local) return local;
  if (wasmUrlLeavesOrigin(url)) return null;
  try {
    const response = await fetch(url, { redirect: "manual" });
    if (!response.ok || response.redirected) return null;
    if (response.type === "opaqueredirect") return null;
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

async function loadReader(): Promise<Pdf417Reader | null> {
  const bytes = await bundledBytes(
    readerWasmUrl,
    "zxing-wasm/reader/zxing_reader.wasm",
  );
  if (!bytes) return null;
  const zxing = await import("zxing-wasm/reader");
  // The binary is handed over, so the library's CDN `locateFile` is never asked.
  await zxing.prepareZXingModule({
    overrides: { wasmBinary: arrayBufferOf(bytes) },
    fireImmediately: true,
  });
  return (input) =>
    zxing.readBarcodes(input, {
      formats: ["PDF417"],
      tryHarder: true,
      tryRotate: true,
      textMode: "Plain",
    });
}

function reader(): Promise<Pdf417Reader | null> {
  if (readerTask) return readerTask;
  const task = loadReader().catch(() => null);
  readerTask = task.then((loaded) => {
    if (!loaded) readerTask = null;
    return loaded;
  });
  return readerTask;
}

/** Latin-1: an AAMVA PDF417 is bytes, including its declared separators. */
function latin1(bytes: Uint8Array): string {
  let out = "";
  for (let index = 0; index < bytes.length; index += 0x8000) {
    out += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  }
  return out;
}

async function readPdf417(input: Blob | ImageData): Promise<string | null> {
  const read = await reader();
  if (!read) return null;
  for (const hit of await read(input)) {
    if (hit.format !== "PDF417" || hit.isValid === false) continue;
    const text = hit.bytes?.length ? latin1(hit.bytes) : (hit.text ?? "");
    if (text.trim() !== "") return text;
  }
  return null;
}

function readPixels(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
): ImageData | null {
  if (!ctx.getImageData) return null;
  try {
    return ctx.getImageData(0, 0, width, height);
  } catch {
    return null;
  }
}

async function rasterize(blob: Blob): Promise<Raster> {
  const size = await headerSize(blob);
  if (size && !withinLimit(size.width, size.height)) {
    return { kind: "oversize" };
  }
  // SAFETY: the runtime global is the browser host; each canvas API is checked before use.
  const host = globalThis as CanvasHost;
  const create = host.createImageBitmap;
  const documentHost = host.document;
  if (!create || !documentHost?.createElement) return { kind: "absent" };
  try {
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
      bitmap.close();
    }
  } catch {
    return { kind: "unreadable" };
  }
}

/** True only when a PNG or JPEG header proves the frame is inside the cap. */
export async function provenWithinLimit(blob: Blob): Promise<boolean> {
  const size = await headerSize(blob);
  return size !== null && withinLimit(size.width, size.height);
}

/**
 * Read a PDF417 barcode from `blob`. Returns the barcode text, or null when
 * the image has none, is too large, or is not a picture this can read.
 */
export async function decodePdf417FromImage(
  blob: Blob,
): Promise<string | null> {
  if (blob.size === 0) return null;
  try {
    const raster = await rasterize(blob);
    if (raster.kind === "oversize") return null;
    if (raster.kind === "pixels") {
      const fromPixels = await readPdf417(raster.image);
      if (fromPixels !== null) return fromPixels;
    }
    // Wasm reads the encoded image only when its header proves the size.
    if (!(await provenWithinLimit(blob))) return null;
    return await readPdf417(blob);
  } catch {
    return null;
  }
}

/** Start loading the reader before the person picks a picture. */
export function preparePdf417Reader(): Promise<void> {
  return reader().then(() => undefined);
}
