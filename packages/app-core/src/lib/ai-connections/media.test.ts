import { crc32, inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import {
  AiImageOutput,
  type AiRasterMime,
  MAX_AI_IMAGE_BYTES,
  decodeAiImage,
} from "./image-output.js";
import { MAX_AI_AUDIO_INPUT_BYTES, validateAiAudio } from "./media.js";
import {
  RASTER_FIXTURES,
  STABILITY_KEY,
  pngChunk,
  pngWithComment,
} from "./stability-tls.test-support.js";

function audio(mimeType = "audio/wav", length = 44) {
  const bytes = new Uint8Array(length);
  bytes.set(new TextEncoder().encode("RIFF"));
  bytes.set(new TextEncoder().encode("WAVE"), 8);
  return { mimeType, bytes };
}

describe("local audio boundary", () => {
  it.each([
    ["audio/webm;codecs=opus", [0x1a, 0x45, 0xdf, 0xa3]],
    ["audio/ogg", [79, 103, 103, 83]],
    ["audio/mpeg", [73, 68, 51, 0]],
    ["audio/mpeg", [255, 251, 0, 0]],
    ["audio/mp4", [0, 0, 0, 0, 102, 116, 121, 112, 0, 0, 0, 0]],
  ])("accepts recognized %s bytes", (mimeType, data) => {
    const bytes = new Uint8Array(data);
    expect(validateAiAudio({ mimeType, bytes })).toEqual({
      mimeType: mimeType.split(";")[0],
      bytes,
    });
  });
  it("normalizes WAV MIME and retains only bounded operation input", () => {
    const input = audio(" Audio/WAV ");
    expect(validateAiAudio(input)).toEqual({
      mimeType: "audio/wav",
      bytes: input.bytes,
    });
    const limit = MAX_AI_AUDIO_INPUT_BYTES;
    expect(validateAiAudio(audio("audio/wav", limit)).bytes.length).toBe(limit);
  });
  it.each([
    {},
    { mimeType: "audio/wav", bytes: [82, 73, 70, 70] },
    { mimeType: "audio/wav", bytes: new Uint8Array() },
    { mimeType: "audio/ogg", bytes: new Uint8Array([79, 103, 103]) },
    { mimeType: "image/png", bytes: new Uint8Array([137, 80, 78, 71]) },
    { ...audio(), source_url: "https://unowned.example/audio" },
    { ...audio(), webhook: true },
    audio("audio/wav", 43),
    audio("audio/wav", MAX_AI_AUDIO_INPUT_BYTES + 1),
    audio("text/plain"),
  ])("rejects malformed, remote or oversized input %#", (input) => {
    expect(() => validateAiAudio(input)).toThrow("recognized local audio");
  });
});

function raster(format: keyof typeof RASTER_FIXTURES) {
  return Buffer.from(RASTER_FIXTURES[format], "base64");
}
const PNG = raster("png");

function rejectBytes(bytes: Uint8Array, mime: AiRasterMime = "image/png") {
  expect(() => AiImageOutput.fromBytes(bytes, mime)).toThrow("invalid");
}
function rejectEncoded(encoded: string) {
  expect(() => decodeAiImage(encoded, "image/png", STABILITY_KEY)).toThrow(
    "invalid",
  );
}
function rejectFraming(bytes: Buffer, mime: AiRasterMime) {
  rejectBytes(bytes.subarray(0, -1), mime);
  rejectBytes(Buffer.concat([bytes, Buffer.from([0])]), mime);
}

function insertChunks(bytes: Buffer, offset: number, ...chunks: Buffer[]) {
  const prefix = bytes.subarray(0, offset);
  return Buffer.concat([prefix, ...chunks, bytes.subarray(offset)]);
}

function pngSize(width: number, height: number) {
  const bytes = Buffer.from(PNG);
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  bytes.writeUInt32BE(crc32(bytes.subarray(12, 29)), 29);
  return bytes;
}

describe("bounded copied raster output, independently generated real files", () => {
  it.each(["png", "jpeg", "webp"] as const)(
    "accepts %s framing with exact metadata and copied bytes",
    (format) => {
      const mime = `image/${format}` as const;
      const bytes = raster(format);
      const result = AiImageOutput.fromBytes(bytes, mime, 23);
      expect(Object.isFrozen(result)).toBe(true);
      const metadata = { mimeType: mime, width: 2, height: 3, seed: 23 };
      expect(result).toMatchObject(metadata);
      expect(result.copyBytes()).toEqual(new Uint8Array(bytes));
      function checkIsolation(source: Uint8Array) {
        source.fill(0);
        expect(result.copyBytes().some((byte) => byte !== 0)).toBe(true);
      }
      checkIsolation(bytes);
      checkIsolation(result.copyBytes());
      result.release();
      result.release();
      expect(() => result.copyBytes()).toThrow("invalid");
    },
  );
  it("validates actual PNG fixture independently, not just a made-up header", () => {
    let offset = 8;
    const data: Buffer[] = [];
    while (offset < PNG.length) {
      const length = PNG.readUInt32BE(offset);
      if (PNG.toString("ascii", offset + 4, offset + 8) === "IDAT")
        data.push(PNG.subarray(offset + 8, offset + 8 + length));
      offset += length + 12;
    }
    expect(inflateSync(Buffer.concat(data)).byteLength).toBe(3 * (1 + 2 * 3));
  });
  it.each([
    "",
    "AA=",
    "AA-_",
    "data:image/png;base64,AA==",
    "A A=",
    "AB==",
    "AAB=",
  ])("rejects malformed or noncanonical base64 %s", rejectEncoded);
  it("rejects encoded allocation excess before decoding or image inspection", () => {
    rejectEncoded("A".repeat(4_000_004));
    rejectBytes(new Uint8Array(MAX_AI_IMAGE_BYTES + 1));
  });
  it.each([
    [0, 1],
    [1, 0],
    [2049, 1],
    [1, 2049],
    [0xffffffff, 0xffffffff],
  ])("rejects out-of-bound PNG dimensions %s/%s", (w, h) => {
    rejectBytes(pngSize(w, h));
  });
  it("rejects wrong MIME, corrupt CRC, truncated and trailing PNG data", () => {
    const corrupt = Buffer.from(PNG);
    corrupt[30] ^= 1;
    rejectBytes(corrupt);
    rejectFraming(PNG, "image/png");
    rejectBytes(PNG, "image/jpeg");
  });
  it("rejects animation and credential reflection in otherwise framed PNG", () => {
    rejectBytes(insertChunks(PNG, -12, pngChunk("acTL", new Uint8Array(8))));
    rejectEncoded(pngWithComment(STABILITY_KEY).toString("base64"));
    rejectEncoded(STABILITY_KEY);
  });
  it("rejects illegal reserved chunk names and nonconsecutive IDAT, including empty IDAT", () => {
    const zero = new Uint8Array([0]);
    rejectBytes(insertChunks(PNG, -12, pngChunk("tExt", zero)));
    const empty = pngChunk("IDAT", new Uint8Array());
    rejectBytes(insertChunks(PNG, 33, empty, pngChunk("tEXt", zero)));
  });
  it.each(["jpeg", "webp"] as const)(
    "rejects truncated/trailing %s",
    (format) => {
      rejectFraming(raster(format), `image/${format}`);
    },
  );
  it("rejects animation flag and huge canvas on extended WebP", () => {
    const extended = Buffer.alloc(18);
    extended.write("VP8X");
    extended.writeUInt32LE(10, 4);
    extended[8] = 2;
    const animated = insertChunks(raster("webp"), 12, extended);
    animated.writeUInt32LE(animated.length - 8, 4);
    rejectBytes(animated, "image/webp");
    animated[20] = 0;
    animated.fill(255, 24, 30);
    rejectBytes(animated, "image/webp");
  });
  it.each([-1, 1.1, 4294967295, Number.NaN, Number.POSITIVE_INFINITY])(
    "rejects invalid seed %s",
    (seed) => {
      expect(() => AiImageOutput.fromBytes(PNG, "image/png", seed)).toThrow(
        "invalid",
      );
    },
  );
});
