/**
 * Downscale a photo in memory before OCR. Object URLs created to decode the
 * file are revoked before this function returns. The bytes are not stored.
 */

/** Far enough to reach a SOF that sits past a large APP segment. */
const JPEG_HEAD = 8 * 1024 * 1024;

export function scaledSize(
  width: number,
  height: number,
  maxEdgePx: number,
): { width: number; height: number } {
  const edge = Math.max(width, height);
  if (!(edge > 0)) return { width: 1, height: 1 };
  if (edge <= maxEdgePx) {
    return { width: Math.round(width), height: Math.round(height) };
  }
  const scale = maxEdgePx / edge;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

function u16(bytes: Uint8Array, offset: number, little: boolean): number {
  const a = bytes[offset] ?? 0;
  const b = bytes[offset + 1] ?? 0;
  return little ? a | (b << 8) : (a << 8) | b;
}

function u32(bytes: Uint8Array, offset: number, little: boolean): number {
  const first = u16(bytes, offset, little);
  const second = u16(bytes, offset + 2, little);
  return little ? first | (second << 16) : (first << 16) | second;
}

function orientationInExif(segment: Uint8Array): number | null {
  if (
    segment.length < 16 ||
    segment[0] !== 0x45 ||
    segment[1] !== 0x78 ||
    segment[2] !== 0x69 ||
    segment[3] !== 0x66 ||
    segment[4] !== 0 ||
    segment[5] !== 0
  ) {
    return null;
  }
  const tiff = segment.subarray(6);
  const little = tiff[0] === 0x49 && tiff[1] === 0x49;
  const big = tiff[0] === 0x4d && tiff[1] === 0x4d;
  if (!little && !big) return null;
  if (u16(tiff, 2, little) !== 42) return null;
  const ifd = u32(tiff, 4, little);
  if (ifd < 0 || ifd + 2 > tiff.length) return null;
  const count = u16(tiff, ifd, little);
  for (let i = 0; i < count; i += 1) {
    const entry = ifd + 2 + i * 12;
    if (entry + 12 > tiff.length) return null;
    if (u16(tiff, entry, little) !== 0x0112) continue;
    const value = u16(tiff, entry + 8, little);
    return value >= 1 && value <= 8 ? value : null;
  }
  return null;
}

/** JPEG EXIF orientation (1–8), or 1 when the file is not a JPEG with that tag. */
export function readJpegOrientation(bytes: Uint8Array): number {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return 1;
  let offset = 2;
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) break;
    const marker = bytes[offset + 1] ?? 0;
    // 0xFF padding runs before the real marker.
    if (marker === 0xff) {
      offset += 1;
      continue;
    }
    if (marker === 0xda || marker === 0xd9) break;
    // Standalone markers (TEM, restart, SOI) carry no length segment.
    if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      offset += 2;
      continue;
    }
    const size = ((bytes[offset + 2] ?? 0) << 8) | (bytes[offset + 3] ?? 0);
    if (size < 2 || offset + 2 + size > bytes.length) break;
    if (marker === 0xe1) {
      const orientation = orientationInExif(
        bytes.subarray(offset + 4, offset + 2 + size),
      );
      if (orientation !== null) return orientation;
    }
    offset += 2 + size;
  }
  return 1;
}

function isStartOfFrame(marker: number): boolean {
  return (
    marker >= 0xc0 &&
    marker <= 0xcf &&
    marker !== 0xc4 &&
    marker !== 0xc8 &&
    marker !== 0xcc
  );
}

function readPngHeaderSize(
  bytes: Uint8Array,
): { width: number; height: number } | null {
  if (bytes.length < 24) return null;
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  for (let index = 0; index < signature.length; index += 1) {
    if (bytes[index] !== signature[index]) return null;
  }
  if (
    bytes[12] !== 0x49 ||
    bytes[13] !== 0x48 ||
    bytes[14] !== 0x44 ||
    bytes[15] !== 0x52
  ) {
    return null;
  }
  const width =
    ((bytes[16] ?? 0) * 0x1000000 +
      ((bytes[17] ?? 0) << 16) +
      ((bytes[18] ?? 0) << 8) +
      (bytes[19] ?? 0)) >>>
    0;
  const height =
    ((bytes[20] ?? 0) * 0x1000000 +
      ((bytes[21] ?? 0) << 16) +
      ((bytes[22] ?? 0) << 8) +
      (bytes[23] ?? 0)) >>>
    0;
  if (width === 0 || height === 0) return null;
  return { width, height };
}

/**
 * Pixel size declared by a PNG IHDR or a JPEG SOF marker. Null when the head
 * bytes do not carry one. Callers can refuse an oversized frame before
 * decoding the whole image.
 */
export function readImageHeaderSize(
  bytes: Uint8Array,
): { width: number; height: number } | null {
  return readPngHeaderSize(bytes) ?? readJpegFrameSize(bytes);
}

/** Sensor size from a JPEG SOF marker, before EXIF orientation is applied. */
function readJpegFrameSize(
  bytes: Uint8Array,
): { width: number; height: number } | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let offset = 2;
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) break;
    const marker = bytes[offset + 1] ?? 0;
    if (marker === 0xff) {
      offset += 1;
      continue;
    }
    if (marker === 0xda || marker === 0xd9) break;
    if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      offset += 2;
      continue;
    }
    const size = ((bytes[offset + 2] ?? 0) << 8) | (bytes[offset + 3] ?? 0);
    if (size < 2 || offset + 2 + size > bytes.length) break;
    if (isStartOfFrame(marker) && offset + 9 <= bytes.length) {
      const height = ((bytes[offset + 5] ?? 0) << 8) | (bytes[offset + 6] ?? 0);
      const width = ((bytes[offset + 7] ?? 0) << 8) | (bytes[offset + 8] ?? 0);
      if (width > 0 && height > 0) return { width, height };
    }
    offset += 2 + size;
  }
  return null;
}

function assertMaxEdge(maxEdgePx: number): void {
  if (!(maxEdgePx > 0) || !Number.isFinite(maxEdgePx)) {
    throw new Error("maxEdgePx must be a positive finite number");
  }
}

async function jpegBytes(file: Blob): Promise<Uint8Array | null> {
  const type = file.type.toLowerCase();
  if (
    type !== "" &&
    type !== "image/jpeg" &&
    type !== "image/jpg" &&
    type !== "image/pjpeg"
  ) {
    return null;
  }
  return new Uint8Array(await file.slice(0, JPEG_HEAD).arrayBuffer());
}

type Drawable = Readonly<{
  width: number;
  height: number;
  draw: (
    ctx: CanvasRenderingContext2D,
    destWidth: number,
    destHeight: number,
  ) => void;
  close: () => void;
}>;

function drawOriented(
  ctx: CanvasRenderingContext2D,
  image: CanvasImageSource,
  orientation: number,
  destWidth: number,
  destHeight: number,
): void {
  const swapped = orientation >= 5 && orientation <= 8;
  const drawWidth = swapped ? destHeight : destWidth;
  const drawHeight = swapped ? destWidth : destHeight;
  ctx.save();
  switch (orientation) {
    case 2:
      ctx.transform(-1, 0, 0, 1, destWidth, 0);
      break;
    case 3:
      ctx.transform(-1, 0, 0, -1, destWidth, destHeight);
      break;
    case 4:
      ctx.transform(1, 0, 0, -1, 0, destHeight);
      break;
    case 5:
      ctx.transform(0, 1, 1, 0, 0, 0);
      break;
    case 6:
      ctx.transform(0, 1, -1, 0, destWidth, 0);
      break;
    case 7:
      ctx.transform(0, -1, -1, 0, destWidth, destHeight);
      break;
    case 8:
      ctx.transform(0, -1, 1, 0, 0, destHeight);
      break;
    default:
      break;
  }
  ctx.drawImage(image, 0, 0, drawWidth, drawHeight);
  ctx.restore();
}

async function headerResize(
  file: Blob,
  maxEdgePx: number,
): Promise<{ resizeWidth: number; resizeHeight: number } | undefined> {
  const headLength = Math.min(file.size, JPEG_HEAD);
  if (headLength < 24) return undefined;
  try {
    const bytes = new Uint8Array(await file.slice(0, headLength).arrayBuffer());
    const size = readImageHeaderSize(bytes);
    if (size === null) return undefined;
    // Orientations 5–8 swap axes before createImageBitmap applies
    // imageOrientation, so the resize box has to be the oriented size.
    const orientation = readJpegOrientation(bytes);
    const transposed = orientation >= 5 && orientation <= 8;
    const width = transposed ? size.height : size.width;
    const height = transposed ? size.width : size.height;
    const edge = Math.max(width, height);
    if (!(edge > maxEdgePx)) return undefined;
    const scaled = scaledSize(width, height, maxEdgePx);
    return { resizeWidth: scaled.width, resizeHeight: scaled.height };
  } catch {
    return undefined;
  }
}

async function decodeWithBitmap(
  file: Blob,
  maxEdgePx: number,
): Promise<Drawable | null> {
  if (typeof createImageBitmap !== "function") return null;
  const resize = await headerResize(file, maxEdgePx);
  try {
    const bitmap = await createImageBitmap(file, {
      imageOrientation: "from-image",
      ...resize,
    });
    return {
      width: bitmap.width,
      height: bitmap.height,
      draw: (ctx, destWidth, destHeight) => {
        ctx.drawImage(bitmap, 0, 0, destWidth, destHeight);
      },
      close: () => {
        bitmap.close();
      },
    };
  } catch {
    return null;
  }
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("could not decode image"));
    image.src = url;
  });
}

async function decodeWithImage(file: Blob): Promise<Drawable> {
  const bytes = await jpegBytes(file);
  const orientation = bytes === null ? 1 : readJpegOrientation(bytes);
  const frame = bytes === null ? null : readJpegFrameSize(bytes);
  const url = URL.createObjectURL(file);
  try {
    const image = await loadImage(url);
    // Current browsers already orient <img>. Flips (2–4) must not be applied
    // again. Axis swaps (5–8) are re-applied only when no SOF was found, or
    // the bitmap is still the sensor size. A SOF past the old 256KB cut used
    // to look missing and rotate an already-oriented bitmap twice.
    const transpose = orientation >= 5 && orientation <= 8;
    const swappedFrame =
      frame !== null &&
      image.naturalWidth === frame.height &&
      image.naturalHeight === frame.width;
    const effective =
      orientation >= 2 && orientation <= 4
        ? 1
        : transpose && swappedFrame
          ? 1
          : orientation;
    const swapped = effective >= 5 && effective <= 8;
    const width = swapped ? image.naturalHeight : image.naturalWidth;
    const height = swapped ? image.naturalWidth : image.naturalHeight;
    return {
      width,
      height,
      draw: (ctx, destWidth, destHeight) => {
        drawOriented(ctx, image, effective, destWidth, destHeight);
      },
      close: () => {
        URL.revokeObjectURL(url);
      },
    };
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
}

function canvasBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("could not encode the prepared image"));
    }, "image/png");
  });
}

/**
 * Scale `file` so its longer edge is at most `maxEdgePx`. JPEG orientation
 * is applied when the platform bitmap decoder does not already honor it.
 */
export async function downscaleImageFile(
  file: File,
  maxEdgePx: number,
): Promise<Blob> {
  assertMaxEdge(maxEdgePx);
  if (file.size === 0) throw new Error("image file is empty");
  const decoded =
    (await decodeWithBitmap(file, maxEdgePx)) ?? (await decodeWithImage(file));
  try {
    const size = scaledSize(decoded.width, decoded.height, maxEdgePx);
    const canvas = document.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("canvas is unavailable");
    decoded.draw(ctx, size.width, size.height);
    return await canvasBlob(canvas);
  } finally {
    decoded.close();
  }
}
