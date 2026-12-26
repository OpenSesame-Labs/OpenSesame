import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { prepareZXingModule, writeBarcode } from "zxing-wasm/writer";
import {
  aamvaCandidatesFromText,
  mapAamvaFields,
  parseAamva,
} from "./aamva.js";
import { decodePdf417FromImage, readImageHeaderSize } from "./barcode.js";

const require = createRequire(import.meta.url);

/** Synthetic AAMVA elements. The names and numbers are fixtures, not a person. */
const SPECIMEN: ReadonlyArray<readonly [string, string]> = [
  ["DAQ", "T12345678"],
  ["DCS", "PUBLIC"],
  ["DAC", "JANE"],
  ["DAD", "Q"],
  ["DBB", "02011990"],
  ["DBA", "02012030"],
  ["DBD", "02012020"],
  ["DAG", "100 MAIN STREET"],
  ["DAH", "APT 2"],
  ["DAI", "SPRINGFIELD"],
  ["DAJ", "VA"],
  ["DAK", "221500000  "],
  ["DCG", "USA"],
  ["DCA", "C, M"],
  ["DCB", "B"],
  ["DCD", "NONE"],
];

type FixtureOptions = {
  readonly iin?: string;
  readonly subfile?: "DL" | "ID";
};

function aamvaPayload(
  fields: ReadonlyArray<readonly [string, string]>,
  options?: FixtureOptions,
): string {
  const separator = "\n";
  const record = "\u001e";
  const terminator = "\r";
  const kind = options?.subfile ?? "DL";
  const iin = options?.iin ?? "636000";
  const body = `${kind}${fields.map(([code, value]) => `${code}${value}`).join(separator)}${terminator}`;
  const jurisdiction = `ZV${terminator}`;
  const prefix = `@${separator}${record}${terminator}ANSI ${iin}0900`;
  const directoryWidth = 20;
  const dataStart = prefix.length + 2 + directoryWidth;
  const bodyOffset = String(dataStart).padStart(4, "0");
  const bodyLength = String(body.length).padStart(4, "0");
  const zOffset = String(dataStart + body.length).padStart(4, "0");
  const zLength = String(jurisdiction.length).padStart(4, "0");
  return `${prefix}02${kind}${bodyOffset}${bodyLength}ZV${zOffset}${zLength}${body}${jurisdiction}`;
}

const specimen = aamvaPayload(SPECIMEN);

function arrayBufferOf(bytes: Uint8Array): ArrayBuffer {
  const copy = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(copy).set(bytes);
  return copy;
}

beforeAll(async () => {
  const wasm = readFileSync(
    require.resolve("zxing-wasm/writer/zxing_writer.wasm"),
  );
  await prepareZXingModule({
    overrides: { wasmBinary: arrayBufferOf(wasm) },
    fireImmediately: true,
  });
});

const readerWasm = require.resolve("zxing-wasm/reader/zxing_reader.wasm");

/** This origin, holding the one file the reader asks for. */
const origin = vi.fn(async (url: string, _init?: RequestInit) =>
  url.endsWith("/zxing_reader.wasm")
    ? new Response(arrayBufferOf(readFileSync(readerWasm)))
    : new Response(null, { status: 404 }),
);

beforeEach(() => {
  origin.mockClear();
  vi.stubGlobal("fetch", origin);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function pdf417Png(text: string): Promise<Blob> {
  const written = await writeBarcode(text, {
    format: "PDF417",
    scale: 3,
    addQuietZones: true,
  });
  if (!written.image || written.error) {
    throw new Error(written.error || "writer produced no image");
  }
  return written.image;
}

describe("parseAamva", () => {
  it("maps a minimal compliant payload onto driving-licence fields", () => {
    expect(parseAamva(specimen)).toEqual({
      licenseNumber: "T12345678",
      issuingCountry: "US",
      issuingRegion: "VA",
      issuedAt: "2020-02-01",
      expiresAt: "2030-02-01",
      categories: ["C", "M"],
      restrictions: "B",
      fullName: { first: "JANE", middle: "Q", last: "PUBLIC" },
      dateOfBirth: "1990-02-01",
      address: {
        street1: "100 MAIN STREET",
        street2: "APT 2",
        city: "SPRINGFIELD",
        state: "VA",
        postalCode: "22150",
        country: "US",
      },
    });
    expect(mapAamvaFields(parseAamva(specimen) ?? {}, "high")).toEqual([
      { fieldId: "licenseNumber", value: "T12345678", confidence: "high" },
      { fieldId: "issuingCountry", value: "US", confidence: "high" },
      { fieldId: "issuingRegion", value: "VA", confidence: "high" },
      { fieldId: "issuedAt", value: "2020-02-01", confidence: "high" },
      { fieldId: "expiresAt", value: "2030-02-01", confidence: "high" },
      { fieldId: "categories", value: ["C", "M"], confidence: "high" },
      { fieldId: "restrictions", value: "B", confidence: "high" },
      {
        fieldId: "fullName",
        value: { first: "JANE", middle: "Q", last: "PUBLIC" },
        confidence: "high",
      },
      { fieldId: "dateOfBirth", value: "1990-02-01", confidence: "high" },
      {
        fieldId: "address",
        value: {
          street1: "100 MAIN STREET",
          street2: "APT 2",
          city: "SPRINGFIELD",
          state: "VA",
          postalCode: "22150",
          country: "US",
        },
        confidence: "high",
      },
    ]);
  });

  it("fills the issuer from the IIN when the card omits region and country", () => {
    const payload = aamvaPayload(
      [
        ["DAQ", "F0000001"],
        ["DCS", "PUBLIC"],
        ["DAC", "JANE"],
        ["DBB", "02011990"],
      ],
      { iin: "636010" },
    );
    expect(parseAamva(payload)).toEqual({
      licenseNumber: "F0000001",
      issuingCountry: "US",
      issuingRegion: "FL",
      dateOfBirth: "1990-02-01",
      fullName: { first: "JANE", last: "PUBLIC" },
    });
  });

  it("takes the issuing state from the IIN, not the holder's address", () => {
    const payload = aamvaPayload(
      [
        ["DAQ", "T12345678"],
        ["DCS", "PUBLIC"],
        ["DAC", "JANE"],
        ["DAG", "1 BAY ROAD"],
        ["DAI", "ANNAPOLIS"],
        ["DAJ", "MD"],
      ],
      { iin: "636000" },
    );
    const values = parseAamva(payload);
    expect(values?.issuingRegion).toBe("VA");
    expect(values?.address).toMatchObject({ city: "ANNAPOLIS", state: "MD" });
  });

  it("does not invent a country or an address for an unknown IIN", () => {
    const payload = aamvaPayload(
      [
        ["DAQ", "U0000001"],
        ["DCS", "PUBLIC"],
        ["DAC", "JANE"],
        ["DBB", "02011990"],
      ],
      { iin: "999999" },
    );
    expect(parseAamva(payload)).toEqual({
      licenseNumber: "U0000001",
      dateOfBirth: "1990-02-01",
      fullName: { first: "JANE", last: "PUBLIC" },
    });
  });

  it("does not emit an address that is only the issuer region", () => {
    const payload = aamvaPayload(
      [
        ["DAQ", "T12345678"],
        ["DCS", "PUBLIC"],
        ["DAC", "JANE"],
        ["DAJ", "VA"],
      ],
      { iin: "636000" },
    );
    expect(parseAamva(payload)).toEqual({
      licenseNumber: "T12345678",
      issuingCountry: "US",
      issuingRegion: "VA",
      fullName: { first: "JANE", last: "PUBLIC" },
    });
  });

  it("reads a Canadian identification card and a legacy full name", () => {
    const payload = aamvaPayload(
      [
        ["DAQ", "C0000001"],
        ["DAA", "PUBLIC,JANE,Q"],
        ["DBB", "19900201"],
        ["DAK", "K1A0B1"],
        ["DAG", "1 QUEEN STREET"],
        ["DAI", "OTTAWA"],
        ["DCG", "CAN"],
        ["DCB", "NONE"],
        ["DAD", "NONE"],
      ],
      { iin: "636012", subfile: "ID" },
    );
    expect(parseAamva(payload)).toEqual({
      licenseNumber: "C0000001",
      issuingCountry: "CA",
      issuingRegion: "ON",
      dateOfBirth: "1990-02-01",
      fullName: { first: "JANE", middle: "Q", last: "PUBLIC" },
      address: {
        street1: "1 QUEEN STREET",
        city: "OTTAWA",
        postalCode: "K1A 0B1",
        country: "CA",
      },
    });
  });

  it("drops an impossible day and still keeps the licence number", () => {
    const payload = aamvaPayload([
      ["DAQ", "T12345678"],
      ["DCS", "PUBLIC"],
      ["DBB", "02311990"],
      ["DBA", "00000000"],
    ]);
    const values = parseAamva(payload);
    expect(values?.licenseNumber).toBe("T12345678");
    expect(values?.dateOfBirth).toBeUndefined();
    expect(values?.expiresAt).toBeUndefined();
    expect(values?.issuingCountry).toBe("US");
    expect(values?.issuingRegion).toBe("VA");
  });

  it("scans the DL subfile when the directory offset is wrong", () => {
    const broken = specimen.replace("DL0041", "DL0000");
    expect(parseAamva(broken)?.licenseNumber).toBe("T12345678");
  });

  it("rejects text that is not an AAMVA header", () => {
    expect(parseAamva("")).toBeNull();
    expect(parseAamva("DAQ T12345678\nDCS PUBLIC")).toBeNull();
    expect(parseAamva("@\n\u001e\rANSI not-a-header")).toBeNull();
    expect(parseAamva(specimen.slice(0, 30))).toBeNull();
  });
});

describe("decodePdf417FromImage", () => {
  it("does not load the reader from a CDN", () => {
    const source = readFileSync(require.resolve("./barcode.ts"), "utf8");
    expect(source).not.toContain("jsdelivr");
    expect(source).not.toContain("fastly");
  });

  it("round-trips a synthetic barcode with the reader from this origin", async () => {
    const image = await pdf417Png(specimen);
    await expect(decodePdf417FromImage(image)).resolves.toBe(specimen);
    expect(origin).toHaveBeenCalledOnce();
    const [url, init] = origin.mock.calls[0] ?? [];
    expect(String(url)).toMatch(/^\//u);
    expect(init).toEqual({ redirect: "manual" });
    expect(aamvaCandidatesFromText(specimen)?.[0]).toEqual({
      fieldId: "licenseNumber",
      value: "T12345678",
      confidence: "high",
    });
    expect(aamvaCandidatesFromText("not a licence")).toBeNull();
    await expect(decodePdf417FromImage(new Blob([]))).resolves.toBeNull();
  });

  it("reads the raw blob when the canvas pixels cannot be read", async () => {
    const image = await pdf417Png(specimen);
    vi.stubGlobal("document", {
      createElement() {
        return {
          width: 0,
          height: 0,
          getContext() {
            return { drawImage() {} };
          },
        };
      },
    });
    vi.stubGlobal("createImageBitmap", async () => ({
      width: 32,
      height: 16,
      close() {},
    }));
    await expect(decodePdf417FromImage(image)).resolves.toBe(specimen);
  });

  it("does not decode a PNG whose header exceeds the pixel cap", async () => {
    const bytes = new Uint8Array(24);
    bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    bytes.set([0x49, 0x48, 0x44, 0x52], 12);
    const edge = 20_000;
    const header = new DataView(bytes.buffer);
    header.setUint32(16, edge);
    header.setUint32(20, edge);
    let decoded = 0;
    vi.stubGlobal("document", {
      createElement() {
        return { width: 0, height: 0, getContext: () => null };
      },
    });
    vi.stubGlobal("createImageBitmap", async () => {
      decoded += 1;
      return { width: edge, height: edge, close() {} };
    });
    const image = new Blob([bytes], { type: "image/png" });
    const fullReads: unknown[] = [];
    const original = image.arrayBuffer.bind(image);
    image.arrayBuffer = async () => {
      fullReads.push("arrayBuffer");
      return original();
    };
    await expect(decodePdf417FromImage(image)).resolves.toBeNull();
    expect(decoded).toBe(0);
    expect(fullReads).toEqual([]);
  });

  it("reads a JPEG frame size past the segments before it", () => {
    const app0 = [0xff, 0xe0, 0x00, 0x04, 0x00, 0x00];
    const sof0 = [0xff, 0xc0, 0x00, 0x0b, 0x08, 0x01, 0x40, 0x02, 0x80];
    const jpeg = new Uint8Array([0xff, 0xd8, ...app0, ...sof0, 0, 0, 0, 0]);
    expect(readImageHeaderSize(jpeg)).toEqual({ width: 640, height: 320 });
    expect(readImageHeaderSize(jpeg.subarray(0, 8))).toBeNull();
    expect(
      readImageHeaderSize(new Uint8Array([0xff, 0xd8, 0xff, 0xda])),
    ).toBeNull();
  });

  it("does not wasm-read bytes that are not an image", async () => {
    const image = new Blob([new Uint8Array(64).fill(0x61)]);
    const reads: string[] = [];
    const original = image.arrayBuffer.bind(image);
    image.arrayBuffer = async () => {
      reads.push("arrayBuffer");
      return original();
    };
    vi.stubGlobal("document", undefined);
    vi.stubGlobal("createImageBitmap", undefined);
    await expect(decodePdf417FromImage(image)).resolves.toBeNull();
    expect(reads).toEqual([]);
  });
});
