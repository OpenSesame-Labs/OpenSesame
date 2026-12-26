/**
 * Scan to fill's on-device text recognition, and what it reads first: the
 * machine-readable zone (MRZ) of a passport (ICAO 9303 TD3) or an identity
 * card (TD1). `text-fields.ts` reads cards and bank details from the same
 * recognizer.
 *
 * Recognition is Tesseract compiled to WebAssembly (`tesseract.js`). Its
 * worker script, its core and its English model are files bundled with this
 * app, never the CDN the library defaults to: the worker is a same-origin
 * script (no blob URL), the model is fetched from this origin, and nothing is
 * cached in IndexedDB. The worker is ended after each read. The zone is
 * parsed by the vault's own MRZ formats, whose check digits reject a misread.
 */

import { isString } from "@opensesame/os-domain";
import { parseItemFormat } from "@opensesame/vault-core";
import type { FieldValue, FieldValues } from "@opensesame/vault-item-types";
import modelUrl from "@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz?url";
import workerUrl from "tesseract.js/dist/worker.min.js?url";
import coreUrl from "tesseract.js-core/tesseract-core-simd-lstm.wasm.js?url";
import { countryCode } from "../countries.js";
import { provenWithinLimit, wasmUrlLeavesOrigin } from "./barcode.js";

/** The item types whose zone this reads. */
export const MRZ_TYPES = ["passport", "identity-document"] as const;
export type MrzType = (typeof MRZ_TYPES)[number];

export function isMrzType(typeId: string): typeId is MrzType {
  return MRZ_TYPES.some((type) => type === typeId);
}

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789<";
const AS_DIGIT: ReadonlyMap<string, string> = new Map(
  Object.entries({
    O: "0",
    Q: "0",
    D: "0",
    I: "1",
    L: "1",
    Z: "2",
    S: "5",
    G: "6",
    B: "8",
  }),
);
const AS_LETTER: ReadonlyMap<string, string> = new Map(
  Object.entries({
    "0": "O",
    "1": "I",
    "2": "Z",
    "5": "S",
    "6": "G",
    "8": "B",
  }),
);

type Span = readonly [start: number, end: number];

/** Where each layout holds digits only, and three-letter country codes. */
const LAYOUTS = {
  passport: {
    width: 44,
    lines: 2,
    digits: [
      [],
      [
        [9, 10],
        [13, 20],
        [21, 28],
        [43, 44],
      ],
    ],
    letters: [[[2, 5]], [[10, 13]]],
  },
  "identity-document": {
    width: 30,
    lines: 3,
    digits: [
      [[14, 15]],
      [
        [0, 7],
        [8, 15],
        [29, 30],
      ],
      [],
    ],
    letters: [[[2, 5]], [[15, 18]], []],
  },
} satisfies Record<
  MrzType,
  {
    width: number;
    lines: number;
    digits: readonly (readonly Span[])[];
    letters: readonly (readonly Span[])[];
  }
>;

/** One recognized line, folded to the MRZ alphabet. */
function fold(line: string): string {
  return (
    line
      .toUpperCase()
      // Two chevrons are often read as one guillemet.
      .replaceAll("«", "<<")
      .replaceAll("‹", "<")
      .replaceAll(/[^A-Z0-9<]/gu, "")
  );
}

function mapSpans(
  line: string,
  spans: readonly Span[],
  table: ReadonlyMap<string, string>,
): string {
  const chars = [...line];
  for (const [start, end] of spans) {
    for (let index = start; index < end && index < chars.length; index += 1) {
      const char = chars[index] ?? "";
      chars[index] = table.get(char) ?? char;
    }
  }
  return chars.join("");
}

/** A name line often loses or gains fillers at its end: pad or trim them. */
function fitFillers(line: string, width: number): string {
  if (line.length === width) return line;
  const body = line.replace(/<+$/u, "");
  return body.length <= width ? body.padEnd(width, "<") : line;
}

function repaired(
  lines: readonly string[],
  type: MrzType,
): readonly string[] | null {
  const layout = LAYOUTS[type];
  const fitted = lines.map((line, index) =>
    // The name line is the first of a passport and the last of a card.
    index === (type === "passport" ? 0 : 2)
      ? fitFillers(line, layout.width)
      : line,
  );
  if (fitted.some((line) => line.length !== layout.width)) return null;
  return fitted.map((line, index) =>
    mapSpans(
      mapSpans(line, layout.digits[index] ?? [], AS_DIGIT),
      layout.letters[index] ?? [],
      AS_LETTER,
    ),
  );
}

function country(value: FieldValue): string {
  return isString(value) ? (countryCode(value) ?? value) : "";
}

/** The holder's name, split where the zone splits it (surname << given). */
function personName(nameField: string): FieldValue {
  const [surname = "", ...given] = nameField.split("<<");
  const words = (part: string) =>
    part.replaceAll("<", " ").replaceAll(/\s+/gu, " ").trim();
  const first = words(given.join(" "));
  const last = words(surname);
  return first ? { first, last } : { last };
}

function fieldsFor(
  type: MrzType,
  lines: readonly string[],
  parsed: FieldValues,
): FieldValues {
  const name =
    type === "passport" ? (lines[0] ?? "").slice(5) : (lines[2] ?? "");
  const out: Record<string, FieldValue> = {};
  for (const [id, value] of Object.entries(parsed)) {
    if (value === "") continue;
    out[id] =
      id === "issuingCountry" || id === "nationality" ? country(value) : value;
  }
  out.fullName = personName(name);
  return out;
}

/**
 * Field values from recognized text, or null when it holds no zone whose
 * check digits pass. Only the given type's layout is tried.
 */
export function mrzFieldsFromText(
  text: string,
  type: MrzType,
): FieldValues | null {
  const layout = LAYOUTS[type];
  const lines = text
    .split(/\r?\n/u)
    .map(fold)
    .filter((line) => line.length >= layout.width - 4);
  for (let start = 0; start + layout.lines <= lines.length; start += 1) {
    const window = repaired(lines.slice(start, start + layout.lines), type);
    if (!window) continue;
    const match = parseItemFormat(type, window.join("\n"));
    if (match) return fieldsFor(type, window, match.values);
  }
  return null;
}

/** One recognition worker: `read` returns the text, `end` stops it. */
type Recognizer = Readonly<{
  read: (image: Blob) => Promise<string>;
  end: () => Promise<void>;
}>;

type TesseractApi = Pick<typeof import("tesseract.js"), "createWorker" | "OEM">;

/** The widest picture handed to recognition; larger photos are scaled down. */
const MAX_WIDTH = 2000;

async function scaled(picture: Blob): Promise<Blob> {
  const host = globalThis;
  if (!host.createImageBitmap || !host.OffscreenCanvas) return picture;
  try {
    const bitmap = await host.createImageBitmap(picture);
    try {
      if (bitmap.width <= MAX_WIDTH) return picture;
      const height = Math.round((bitmap.height * MAX_WIDTH) / bitmap.width);
      const canvas = new host.OffscreenCanvas(MAX_WIDTH, height);
      const ctx = canvas.getContext("2d");
      if (!ctx) return picture;
      ctx.drawImage(bitmap, 0, 0, MAX_WIDTH, height);
      return await canvas.convertToBlob({ type: "image/png" });
    } finally {
      bitmap.close();
    }
  } catch {
    return picture;
  }
}

const MODEL_FILE = "/eng.traineddata.gz";

/**
 * The folder Tesseract fetches `eng.traineddata.gz` from. It builds that URL
 * itself, so the build keeps the file's name (`code-splitting.mjs`). Handing
 * the model over as bytes is not an option: tesseract.js 7.0.0 initializes
 * with the bytes where the language code belongs.
 */
export function modelFolder(url: string): string | null {
  if (!url.endsWith(MODEL_FILE) || wasmUrlLeavesOrigin(url)) return null;
  return url.slice(0, -MODEL_FILE.length);
}

/** A worker for one read; `alphabet` limits what it may recognize. */
async function startRecognizer(alphabet: string | null): Promise<Recognizer> {
  const langPath = modelFolder(modelUrl);
  if (langPath === null || [workerUrl, coreUrl].some(wasmUrlLeavesOrigin)) {
    throw new Error("scan-fill: recognizer files must come from this app");
  }
  const loaded: TesseractApi & { default?: TesseractApi } = await import(
    "tesseract.js"
  );
  // A CommonJS package: the bundle may expose it only as its default export.
  const tesseract = loaded.default ?? loaded;
  // A failed step after loading reaches only the error handler; without this
  // the worker's promise would never settle.
  let fail: (reason: Error) => void = () => {};
  const failed = new Promise<never>((_, reject) => {
    fail = reject;
  });
  failed.catch(() => {});
  const worker = await Promise.race([
    tesseract.createWorker("eng", tesseract.OEM.LSTM_ONLY, {
      workerPath: workerUrl,
      corePath: coreUrl,
      langPath,
      workerBlobURL: false,
      cacheMethod: "none",
      gzip: true,
      errorHandler: () => fail(new Error("scan-fill: the recognizer failed")),
    }),
    failed,
  ]);
  if (alphabet)
    await worker.setParameters({ tessedit_char_whitelist: alphabet });
  return {
    read: async (image) => (await worker.recognize(image)).data.text,
    end: async () => {
      await worker.terminate();
    },
  };
}

/** Tests replace `start`; reads go through it. */
export const mrzSeams = { start: startRecognizer };

/**
 * The text in a photo, recognized on this device, or null when the picture
 * is empty or not proved within the pixel cap. Throws when the recognizer
 * cannot start.
 */
export async function recognizeText(
  picture: Blob,
  alphabet: string | null,
): Promise<string | null> {
  if (picture.size === 0 || !(await provenWithinLimit(picture))) return null;
  const worker = await mrzSeams.start(alphabet);
  try {
    return await worker.read(await scaled(picture));
  } finally {
    await worker.end();
  }
}

/**
 * Field values from a photo of a travel document, or null when the photo
 * holds no zone this can read. Throws when the recognizer cannot start.
 */
export async function readMrz(
  picture: Blob,
  type: MrzType,
): Promise<FieldValues | null> {
  const text = await recognizeText(picture, ALPHABET);
  return text === null ? null : mrzFieldsFromText(text, type);
}
