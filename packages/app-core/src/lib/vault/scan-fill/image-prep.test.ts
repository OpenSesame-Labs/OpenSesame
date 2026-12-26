/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  downscaleImageFile,
  readJpegOrientation,
  scaledSize,
} from "./image-prep.js";

const created: string[] = [];
const revoked: string[] = [];
const originalGetContext = HTMLCanvasElement.prototype.getContext;
const originalToBlob = HTMLCanvasElement.prototype.toBlob;

function jpegWithOrientation(orientation: number): Uint8Array<ArrayBuffer> {
  const tiff = new Uint8Array([
    0x49,
    0x49,
    0x2a,
    0x00,
    0x08,
    0x00,
    0x00,
    0x00,
    0x01,
    0x00,
    0x12,
    0x01,
    0x03,
    0x00,
    0x01,
    0x00,
    0x00,
    0x00,
    orientation,
    0x00,
    0x00,
    0x00,
  ]);
  const payload = new Uint8Array(6 + tiff.length);
  payload.set([0x45, 0x78, 0x69, 0x66, 0x00, 0x00], 0);
  payload.set(tiff, 6);
  const size = payload.length + 2;
  const bytes = new Uint8Array(2 + 2 + 2 + payload.length);
  bytes[0] = 0xff;
  bytes[1] = 0xd8;
  bytes[2] = 0xff;
  bytes[3] = 0xe1;
  bytes[4] = (size >> 8) & 0xff;
  bytes[5] = size & 0xff;
  bytes.set(payload, 6);
  return bytes;
}

function jpegWithFrame(
  orientation: number,
  width: number,
  height: number,
): Uint8Array<ArrayBuffer> {
  const app1 = jpegWithOrientation(orientation);
  const sof = new Uint8Array([
    0xff,
    0xc0,
    0x00,
    0x0b,
    0x08,
    (height >> 8) & 0xff,
    height & 0xff,
    (width >> 8) & 0xff,
    width & 0xff,
    0x01,
    0x01,
    0x11,
    0x00,
  ]);
  const bytes = new Uint8Array(app1.length + sof.length);
  bytes.set(app1, 0);
  bytes.set(sof, app1.length);
  return bytes;
}

function pngHeader(width: number, height: number): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(24);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  bytes[12] = 0x49;
  bytes[13] = 0x48;
  bytes[14] = 0x44;
  bytes[15] = 0x52;
  bytes[16] = (width >>> 24) & 0xff;
  bytes[17] = (width >>> 16) & 0xff;
  bytes[18] = (width >>> 8) & 0xff;
  bytes[19] = width & 0xff;
  bytes[20] = (height >>> 24) & 0xff;
  bytes[21] = (height >>> 16) & 0xff;
  bytes[22] = (height >>> 8) & 0xff;
  bytes[23] = height & 0xff;
  return bytes;
}

function stubCanvas(): { width: number; height: number }[] {
  const seen: { width: number; height: number }[] = [];
  HTMLCanvasElement.prototype.getContext = function getContext(
    this: HTMLCanvasElement,
  ) {
    seen.push(this);
    return {
      save() {},
      restore() {},
      transform() {},
      drawImage() {},
    };
  } as unknown as typeof HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.toBlob = function toBlob(callback) {
    callback?.(
      new Blob([`${this.width}x${this.height}`], { type: "image/png" }),
    );
  };
  return seen;
}

afterEach(() => {
  created.length = 0;
  revoked.length = 0;
  HTMLCanvasElement.prototype.getContext = originalGetContext;
  HTMLCanvasElement.prototype.toBlob = originalToBlob;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("readJpegOrientation", () => {
  it("reads the EXIF orientation tag", () => {
    expect(readJpegOrientation(jpegWithOrientation(6))).toBe(6);
  });

  it("returns 1 when the file is not a JPEG", () => {
    expect(readJpegOrientation(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBe(
      1,
    );
  });

  it("skips 0xFF padding and length-less restart markers without desyncing", () => {
    // SOI, a 0xFF padding run, a standalone restart marker (0xFFD0 carries no
    // length segment), then the APP1 EXIF segment.
    const app1 = jpegWithOrientation(6).slice(2);
    const bytes = new Uint8Array(5 + app1.length);
    bytes[0] = 0xff;
    bytes[1] = 0xd8;
    bytes[2] = 0xff;
    bytes[3] = 0xff;
    bytes[4] = 0xd0;
    bytes.set(app1, 5);
    expect(readJpegOrientation(bytes)).toBe(6);
  });
});

describe("scaledSize", () => {
  it("shrinks the long edge and keeps the aspect ratio", () => {
    expect(scaledSize(4000, 2000, 1600)).toEqual({ width: 1600, height: 800 });
  });

  it("leaves an image that already fits", () => {
    expect(scaledSize(100, 80, 1600)).toEqual({ width: 100, height: 80 });
  });
});

describe("downscaleImageFile", () => {
  it("rejects an empty file and a non-positive edge", async () => {
    const empty = new File([], "empty.png", { type: "image/png" });
    await expect(downscaleImageFile(empty, 1600)).rejects.toThrow(/empty/);
    const photo = new File([new Uint8Array([1])], "a.png", {
      type: "image/png",
    });
    await expect(downscaleImageFile(photo, 0)).rejects.toThrow(/maxEdgePx/);
    await expect(downscaleImageFile(photo, Number.NaN)).rejects.toThrow(
      /maxEdgePx/,
    );
  });

  it("downscales a bitmap and closes it without an object URL", async () => {
    const canvases = stubCanvas();
    let closed = false;
    vi.stubGlobal("createImageBitmap", async () => ({
      width: 4000,
      height: 2000,
      close() {
        closed = true;
      },
    }));
    const create = vi.spyOn(URL, "createObjectURL");
    const file = new File([new Uint8Array([1, 2, 3])], "card.png", {
      type: "image/png",
    });
    const blob = await downscaleImageFile(file, 1600);
    expect(await blob.text()).toBe("1600x800");
    expect(canvases[0]).toMatchObject({ width: 1600, height: 800 });
    expect(closed).toBe(true);
    expect(create).not.toHaveBeenCalled();
  });

  it("resizes from the header when the declared edge exceeds the cap", async () => {
    stubCanvas();
    const options: unknown[] = [];
    vi.stubGlobal(
      "createImageBitmap",
      async (_file: Blob, opts?: unknown) => {
        options.push(opts);
        return {
          width: 1600,
          height: 800,
          close() {},
        };
      },
    );
    const wide = pngHeader(4000, 2000);
    await downscaleImageFile(
      new File([wide], "wide.png", { type: "image/png" }),
      1600,
    );
    expect(options[0]).toMatchObject({
      imageOrientation: "from-image",
      resizeWidth: 1600,
      resizeHeight: 800,
    });
    options.length = 0;
    await downscaleImageFile(
      new File([new Uint8Array([1, 2, 3])], "stub.png", { type: "image/png" }),
      1600,
    );
    expect(options[0]).toEqual({ imageOrientation: "from-image" });
    expect(options[0]).not.toHaveProperty("resizeWidth");
  });

  it("swaps the resize box for EXIF orientations that transpose axes", async () => {
    stubCanvas();
    const options: unknown[] = [];
    vi.stubGlobal(
      "createImageBitmap",
      async (_file: Blob, opts?: unknown) => {
        options.push(opts);
        return { width: 1200, height: 1600, close() {} };
      },
    );
    await downscaleImageFile(
      new File([jpegWithFrame(6, 4000, 3000)], "portrait.jpg", {
        type: "image/jpeg",
      }),
      1600,
    );
    expect(options[0]).toMatchObject({
      imageOrientation: "from-image",
      resizeWidth: 1200,
      resizeHeight: 1600,
    });
    options.length = 0;
    await downscaleImageFile(
      new File([jpegWithFrame(1, 4000, 3000)], "landscape.jpg", {
        type: "image/jpeg",
      }),
      1600,
    );
    expect(options[0]).toMatchObject({
      imageOrientation: "from-image",
      resizeWidth: 1600,
      resizeHeight: 1200,
    });
  });

  it("revokes the object URL used when bitmap decode falls back", async () => {
    stubCanvas();
    vi.stubGlobal("createImageBitmap", async () => {
      throw new Error("no bitmap");
    });
    vi.spyOn(URL, "createObjectURL").mockImplementation(() => {
      const url = `blob:https://unit.test/${created.length}`;
      created.push(url);
      return url;
    });
    vi.spyOn(URL, "revokeObjectURL").mockImplementation((url) => {
      revoked.push(String(url));
    });
    class FakeImage {
      onload: (() => void) | null = null;
      naturalWidth = 100;
      naturalHeight = 200;
      set src(_value: string) {
        queueMicrotask(() => this.onload?.());
      }
    }
    vi.stubGlobal("Image", FakeImage);
    const oriented = jpegWithOrientation(6);
    const copy = new ArrayBuffer(oriented.byteLength);
    new Uint8Array(copy).set(oriented);
    const file = new File([copy], "card.jpg", { type: "image/jpeg" });
    const blob = await downscaleImageFile(file, 1000);
    expect(await blob.text()).toBe("200x100");
    expect(created).toHaveLength(1);
    expect(revoked).toEqual(created);
  });

  it("does not apply EXIF again when the bitmap already matches the oriented size", async () => {
    const transforms: unknown[][] = [];
    HTMLCanvasElement.prototype.getContext = function getContext() {
      return {
        save() {},
        restore() {},
        transform(...args: unknown[]) {
          transforms.push(args);
        },
        drawImage() {},
      };
    } as unknown as typeof HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.toBlob = function toBlob(callback) {
      callback?.(
        new Blob([`${this.width}x${this.height}`], { type: "image/png" }),
      );
    };
    vi.stubGlobal("createImageBitmap", async () => {
      throw new Error("no bitmap");
    });
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:https://unit.test/jpeg");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    class FakeImage {
      onload: (() => void) | null = null;
      naturalWidth = 200;
      naturalHeight = 100;
      set src(_value: string) {
        queueMicrotask(() => this.onload?.());
      }
    }
    vi.stubGlobal("Image", FakeImage);
    const oriented = jpegWithFrame(6, 100, 200);
    const copy = new ArrayBuffer(oriented.byteLength);
    new Uint8Array(copy).set(oriented);
    const file = new File([copy], "card.jpg", { type: "image/jpeg" });
    const blob = await downscaleImageFile(file, 1000);
    expect(await blob.text()).toBe("200x100");
    expect(transforms).toEqual([]);
  });

  it("does not apply a flip again on the image element path", async () => {
    const transforms: unknown[][] = [];
    HTMLCanvasElement.prototype.getContext = function getContext() {
      return {
        save() {},
        restore() {},
        transform(...args: unknown[]) {
          transforms.push(args);
        },
        drawImage() {},
      };
    } as unknown as typeof HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.toBlob = function toBlob(callback) {
      callback?.(
        new Blob([`${this.width}x${this.height}`], { type: "image/png" }),
      );
    };
    vi.stubGlobal("createImageBitmap", async () => {
      throw new Error("no bitmap");
    });
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:https://unit.test/flip");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    class FakeImage {
      onload: (() => void) | null = null;
      naturalWidth = 100;
      naturalHeight = 200;
      set src(_value: string) {
        queueMicrotask(() => this.onload?.());
      }
    }
    vi.stubGlobal("Image", FakeImage);
    const oriented = jpegWithFrame(2, 100, 200);
    const copy = new ArrayBuffer(oriented.byteLength);
    new Uint8Array(copy).set(oriented);
    const file = new File([copy], "card.jpg", { type: "image/jpeg" });
    const blob = await downscaleImageFile(file, 1000);
    expect(await blob.text()).toBe("100x200");
    expect(transforms).toEqual([]);
  });

  it("finds a SOF past 256KB and does not rotate an already-oriented bitmap", async () => {
    const transforms: unknown[][] = [];
    HTMLCanvasElement.prototype.getContext = function getContext() {
      return {
        save() {},
        restore() {},
        transform(...args: unknown[]) {
          transforms.push(args);
        },
        drawImage() {},
      };
    } as unknown as typeof HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.toBlob = function toBlob(callback) {
      callback?.(
        new Blob([`${this.width}x${this.height}`], { type: "image/png" }),
      );
    };
    vi.stubGlobal("createImageBitmap", async () => {
      throw new Error("no bitmap");
    });
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:https://unit.test/late");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    class FakeImage {
      onload: (() => void) | null = null;
      naturalWidth = 200;
      naturalHeight = 100;
      set src(_value: string) {
        queueMicrotask(() => this.onload?.());
      }
    }
    vi.stubGlobal("Image", FakeImage);
    const app1 = jpegWithOrientation(6);
    const chunks: Uint8Array[] = [app1];
    let remaining = 300 * 1024;
    while (remaining > 0) {
      const payload = Math.min(remaining, 60000);
      const segment = new Uint8Array(4 + payload);
      segment[0] = 0xff;
      segment[1] = 0xfe;
      const size = payload + 2;
      segment[2] = (size >> 8) & 0xff;
      segment[3] = size & 0xff;
      chunks.push(segment);
      remaining -= payload;
    }
    const width = 100;
    const height = 200;
    chunks.push(
      new Uint8Array([
        0xff,
        0xc0,
        0x00,
        0x0b,
        0x08,
        (height >> 8) & 0xff,
        height & 0xff,
        (width >> 8) & 0xff,
        width & 0xff,
        0x01,
        0x01,
        0x11,
        0x00,
      ]),
    );
    const oriented = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0));
    let offset = 0;
    for (const chunk of chunks) {
      oriented.set(chunk, offset);
      offset += chunk.length;
    }
    expect(oriented.length).toBeGreaterThan(256 * 1024);
    const copy = new ArrayBuffer(oriented.byteLength);
    new Uint8Array(copy).set(oriented);
    const file = new File([copy], "card.jpg", { type: "image/jpeg" });
    const blob = await downscaleImageFile(file, 1000);
    expect(await blob.text()).toBe("200x100");
    expect(transforms).toEqual([]);
  });
});
