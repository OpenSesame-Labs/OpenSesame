/** @vitest-environment jsdom */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ScanFillNetworkError,
  scanFillWorkerPrelude,
} from "./network-guard.js";

const dynamicProtos = [
  Function.prototype,
  (async function () {}).constructor.prototype,
  (function* () {}).constructor.prototype,
  (async function* () {}).constructor.prototype,
];
const savedDynamic = dynamicProtos.map((proto) =>
  Object.getOwnPropertyDescriptor(proto, "constructor"),
);
import { loadOcrEngine, runScanFillOcr } from "./ocr-engine.js";
import type { ScanFillOcrModule, ScanFillWorkerOptions } from "./types.js";

const ASSETS = {
  workerPath: "/OpenSesame/scan-fill/worker.min.js",
  corePath: "/OpenSesame/scan-fill/tesseract-core-simd-lstm.wasm.js",
  langPath: "/OpenSesame/scan-fill",
};

const blobUrls: string[] = [];
const revoked: string[] = [];
const originalGetContext = HTMLCanvasElement.prototype.getContext;
const originalToBlob = HTMLCanvasElement.prototype.toBlob;

afterEach(() => {
  blobUrls.length = 0;
  revoked.length = 0;
  HTMLCanvasElement.prototype.getContext = originalGetContext;
  HTMLCanvasElement.prototype.toBlob = originalToBlob;
  for (let index = 0; index < dynamicProtos.length; index += 1) {
    const descriptor = savedDynamic[index];
    if (!descriptor) continue;
    Object.defineProperty(dynamicProtos[index] ?? {}, "constructor", descriptor);
  }
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function stubBlobUrls(): void {
  vi.spyOn(URL, "createObjectURL").mockImplementation(() => {
    const url = `blob:https://unit.test/${blobUrls.length}`;
    blobUrls.push(url);
    return url;
  });
  vi.spyOn(URL, "revokeObjectURL").mockImplementation((url) => {
    revoked.push(String(url));
  });
}

function moduleWith(
  recognize: (image: Blob) => Promise<{ data: { text?: string } }>,
  createWorker?: ScanFillOcrModule["createWorker"],
  mintBlob = false,
): {
  imported: ScanFillOcrModule;
  options: ScanFillWorkerOptions[];
  terminated: { count: number };
} {
  const options: ScanFillWorkerOptions[] = [];
  const terminated = { count: 0 };
  const imported: ScanFillOcrModule = {
    createWorker:
      createWorker ??
      (async (_langs, _oem, workerOptions) => {
        options.push(workerOptions);
        if (mintBlob) URL.createObjectURL(new Blob(["worker"]));
        return {
          recognize,
          async terminate() {
            terminated.count += 1;
          },
        };
      }),
  };
  return { imported, options, terminated };
}

describe("loadOcrEngine", () => {
  type MutableOcrModule = {
    -readonly [K in keyof ScanFillOcrModule]: ScanFillOcrModule[K];
  };

  it("does not name tesseract in this package", () => {
    const source = readFileSync(
      join(process.cwd(), "src/lib/vault/scan-fill/ocr-engine.ts"),
      "utf8",
    );
    expect(source).not.toContain("tesseract.js");
  });

  it("fetches only the three same-origin assets while loading", async () => {
    stubBlobUrls();
    const fetchSpy = vi.fn(
      async (_input: RequestInfo | URL) => new Response("asset"),
    );
    vi.stubGlobal("fetch", fetchSpy);
    const engineModule = await import("./ocr-engine.js");
    expect(fetchSpy).not.toHaveBeenCalled();
    const { imported, options } = moduleWith(async () => ({
      data: { text: "" },
    }));
    let importedRuntime = false;
    const engine = await engineModule.loadOcrEngine({
      assets: ASSETS,
      importRuntime: async () => {
        importedRuntime = true;
        return imported;
      },
    });
    expect(importedRuntime).toBe(true);
    expect(fetchSpy.mock.calls.map((call) => String(call[0]))).toEqual([
      ASSETS.workerPath,
      ASSETS.corePath,
      `${ASSETS.langPath}/eng.traineddata.gz`,
    ]);
    expect(options[0]?.workerPath).toBe(ASSETS.workerPath);
    expect(options[0]?.corePath).toBe(ASSETS.corePath);
    expect(options[0]?.langPath).toBe(ASSETS.langPath);
    expect(options[0]).toMatchObject({
      cacheMethod: "none",
      gzip: true,
      workerBlobURL: false,
    });
    options[0]?.logger({ status: "recognizing text", progress: 1 });
    expect(fetchSpy).toHaveBeenCalledTimes(3);
    await engine.terminate();
  });

  it("refuses a core script that imports or a worker that can exfiltrate", async () => {
    const { imported } = moduleWith(async () => ({ data: { text: "" } }));
    let created = false;
    (imported as MutableOcrModule).createWorker = async () => {
      created = true;
      throw new Error("created");
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith(".wasm.js")) {
          return new Response("import('https://cdn.example/core')");
        }
        return new Response("var worker = 1;");
      }),
    );
    await expect(
      loadOcrEngine({
        assets: ASSETS,
        importRuntime: async () => imported,
      }),
    ).rejects.toThrow(/imports a remote module/);
    expect(created).toBe(false);

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith("worker.min.js")) {
          return new Response("new WebSocket('wss://cdn.example/leak')");
        }
        return new Response("var core = 1;");
      }),
    );
    await expect(
      loadOcrEngine({
        assets: ASSETS,
        importRuntime: async () => imported,
      }),
    ).rejects.toThrow(/imports a remote module/);
    expect(created).toBe(false);
  });

  it("rejects worker scripts that open an exfil channel", async () => {
    const scripts = [
      "navigator.serviceWorker.register('/sw.js')",
      "const picture = new Image();",
      "const AsyncFunction = (async function () {}).constructor;",
      "document.createElement('iframe')",
      "document.createElementNS('http://www.w3.org/1999/xhtml', 'script')",
    ];
    for (const source of scripts) {
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: RequestInfo | URL) => {
          if (String(input).endsWith("worker.min.js")) return new Response(source);
          return new Response("var core = 1;");
        }),
      );
      await expect(
        loadOcrEngine({
          assets: ASSETS,
          importRuntime: async () =>
            moduleWith(async () => ({ data: { text: "" } })).imported,
        }),
      ).rejects.toThrow(/imports a remote module/);
    }
  });

  it("spawns the prelude when the worker file has no guard", async () => {
    const constructed: string[] = [];
    const previous = globalThis.Worker;
    globalThis.Worker = class {
      constructor(url: string) {
        constructed.push(String(url));
      }
    } as unknown as typeof Worker;
    const blobs: Blob[] = [];
    vi.spyOn(URL, "createObjectURL").mockImplementation((object) => {
      if (object instanceof Blob) blobs.push(object);
      return `blob:https://unit.test/${blobs.length}`;
    });
    vi.stubGlobal("fetch", async () => new Response("var worker = 1;"));
    try {
      const engine = await loadOcrEngine({
        assets: ASSETS,
        importRuntime: async () => ({
          createWorker: async (_langs, _oem, workerOptions) => {
            expect(workerOptions.workerBlobURL).toBe(false);
            new Worker(workerOptions.workerPath);
            return {
              async recognize() {
                return { data: { text: "" } };
              },
              async terminate() {},
            };
          },
        }),
      });
      expect(constructed).toHaveLength(1);
      expect(constructed[0]?.startsWith("blob:")).toBe(true);
      const prelude = await blobs[0]?.text();
      expect(prelude).toContain("/*scan-fill-worker-guard*/");
      expect(prelude).toContain(ASSETS.workerPath);
      expect(prelude).toContain("loadScript(workerBlob)");
      await engine.terminate();
    } finally {
      globalThis.Worker = previous;
    }
  });

  it("keeps the same-origin worker when the guard is already prepended", async () => {
    const prefix = scanFillWorkerPrelude(
      ASSETS.langPath,
      ASSETS.workerPath,
      ASSETS.corePath,
      { loadWorker: false },
    );
    const constructed: string[] = [];
    const previous = globalThis.Worker;
    globalThis.Worker = class {
      constructor(url: string) {
        constructed.push(String(url));
      }
    } as unknown as typeof Worker;
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      if (String(input).endsWith("worker.min.js")) {
        return new Response(`${prefix}\nvar worker = 1;\n`);
      }
      return new Response("var core = 1;");
    });
    try {
      const engine = await loadOcrEngine({
        assets: ASSETS,
        importRuntime: async () => ({
          createWorker: async (_langs, _oem, workerOptions) => {
            expect(workerOptions.workerBlobURL).toBe(false);
            new Worker(workerOptions.workerPath);
            return {
              async recognize() {
                return { data: { text: "" } };
              },
              async terminate() {},
            };
          },
        }),
      });
      expect(constructed).toEqual([ASSETS.workerPath]);
      await engine.terminate();
    } finally {
      globalThis.Worker = previous;
    }
  });

  it("refuses a remote worker, core, or language path before importing", async () => {
    let importedRuntime = false;
    await expect(
      loadOcrEngine({
        assets: {
          ...ASSETS,
          workerPath:
            "https://cdn.jsdelivr.net/npm/tesseract.js/dist/worker.min.js",
        },
        importRuntime: async () => {
          importedRuntime = true;
          throw new Error("imported");
        },
      }),
    ).rejects.toThrow(/same-origin/);
    expect(importedRuntime).toBe(false);
  });

  it("refuses a protocol-relative asset path before importing", async () => {
    let importedRuntime = false;
    await expect(
      loadOcrEngine({
        assets: {
          ...ASSETS,
          workerPath: "//cdn.example/worker.min.js",
        },
        importRuntime: async () => {
          importedRuntime = true;
          throw new Error("imported");
        },
      }),
    ).rejects.toThrow(/same-origin/);
    expect(importedRuntime).toBe(false);
  });

  it("refuses backslash, control, data, file, and javascript asset paths", async () => {
    const bad = [
      "\\\\cdn.example\\worker.min.js",
      "\\/cdn.example/worker.min.js",
      "ht\ttps://cdn.example/worker.min.js",
      "data:text/javascript,worker.min.js",
      "file:///tmp/worker.min.js",
      "javascript:alert(1)//worker.min.js",
      "blob:https://unit.test/worker.min.js",
    ];
    for (const workerPath of bad) {
      let importedRuntime = false;
      await expect(
        loadOcrEngine({
          assets: { ...ASSETS, workerPath },
          importRuntime: async () => {
            importedRuntime = true;
            throw new Error("imported");
          },
        }),
      ).rejects.toThrow(/same-origin/);
      expect(importedRuntime).toBe(false);
    }
  });

  it("revokes worker blob URLs after terminate, and on a failed start", async () => {
    stubBlobUrls();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("asset")),
    );
    const { imported, terminated } = moduleWith(
      async () => ({
        data: { text: "" },
      }),
      undefined,
      true,
    );
    const engine = await loadOcrEngine({
      assets: ASSETS,
      importRuntime: async () => imported,
    });
    expect(blobUrls.length).toBeGreaterThan(0);
    expect(blobUrls.every((url) => url.startsWith("blob:"))).toBe(true);
    expect(revoked).toEqual([]);
    await engine.terminate();
    await engine.terminate();
    expect(terminated.count).toBe(1);
    expect(revoked).toEqual(blobUrls);

    revoked.length = 0;
    blobUrls.length = 0;
    await expect(
      loadOcrEngine({
        assets: ASSETS,
        importRuntime: async () => ({
          createWorker: async () => {
            URL.createObjectURL(new Blob(["worker"]));
            throw new Error("worker failed");
          },
        }),
      }),
    ).rejects.toThrow(/worker failed/);
    expect(revoked).toEqual(blobUrls);
  });

  it("does not revoke another in-flight load's blob URLs", async () => {
    stubBlobUrls();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("asset")),
    );
    let releaseA: () => void = () => {};
    const gateA = new Promise<void>((resolve) => {
      releaseA = resolve;
    });
    let enteredA: () => void = () => {};
    const entered = new Promise<void>((resolve) => {
      enteredA = resolve;
    });
    const urlsA: string[] = [];
    const engineA = loadOcrEngine({
      assets: ASSETS,
      importRuntime: async () => ({
        createWorker: async () => {
          enteredA();
          await gateA;
          urlsA.push(URL.createObjectURL(new Blob(["a-after-await"])));
          return {
            recognize: async () => ({ data: { text: "" } }),
            async terminate() {},
          };
        },
      }),
    });
    try {
      await entered;
      const engineB = loadOcrEngine({
        assets: ASSETS,
        importRuntime: async () => ({
          createWorker: async () => {
            URL.createObjectURL(new Blob(["b-only"]));
            throw new Error("b failed");
          },
        }),
      });
      releaseA();
      const engine = await engineA;
      expect(urlsA.length).toBeGreaterThan(0);
      await expect(engineB).rejects.toThrow("b failed");
      for (const url of urlsA) expect(revoked).not.toContain(url);
      await engine.terminate();
      for (const url of urlsA) expect(revoked).toContain(url);
    } finally {
      releaseA();
      await engineA.catch(() => {});
    }
  });
});

describe("recognizeText", () => {
  it("blocks http(s), relative URLs, XHR, WebSocket, and sendBeacon during recognize", async () => {
    stubBlobUrls();
    const fetchSpy = vi.fn(
      async (_input: RequestInfo | URL) => new Response("no"),
    );
    vi.stubGlobal("fetch", fetchSpy);
    const opened: string[] = [];
    class FakeXHR {
      open(_method: string, url: string) {
        opened.push(url);
      }
    }
    vi.stubGlobal("XMLHttpRequest", FakeXHR);
    class FakeSocket {
      constructor(url: string) {
        opened.push(url);
      }
    }
    vi.stubGlobal("WebSocket", FakeSocket);
    const stored: string[] = [];
    vi.stubGlobal("localStorage", {
      setItem(key: string, value: string) {
        stored.push(`${key}=${value}`);
      },
      getItem: () => null,
    });
    const logs: unknown[] = [];
    vi.spyOn(console, "log").mockImplementation((...args) => {
      logs.push(args);
    });
    vi.spyOn(console, "info").mockImplementation((...args) => {
      logs.push(args);
    });
    const beacons: string[] = [];
    const originalBeacon = navigator.sendBeacon?.bind(navigator);
    navigator.sendBeacon = (url: string | URL) => {
      beacons.push(String(url));
      return true;
    };

    const engine = await loadOcrEngine({
      assets: ASSETS,
      importRuntime: async () =>
        moduleWith(async () => {
          await fetch("https://cdn.example/leak");
          return { data: { text: "SECRET-TEXT" } };
        }).imported,
    });
    const afterLoad = fetchSpy.mock.calls.length;
    expect(fetchSpy.mock.calls.map((call) => String(call[0]))).toEqual([
      ASSETS.workerPath,
      ASSETS.corePath,
      `${ASSETS.langPath}/eng.traineddata.gz`,
    ]);
    await expect(
      engine.recognizeText(new Blob(["image"])),
    ).rejects.toBeInstanceOf(ScanFillNetworkError);
    expect(fetchSpy).toHaveBeenCalledTimes(afterLoad);

    const relative = await loadOcrEngine({
      assets: ASSETS,
      importRuntime: async () =>
        moduleWith(async () => {
          await fetch("/scan-fill/eng.traineddata.gz");
          return { data: { text: "SECRET-TEXT" } };
        }).imported,
    });
    await expect(
      relative.recognizeText(new Blob(["image"])),
    ).rejects.toBeInstanceOf(ScanFillNetworkError);

    const xhrEngine = await loadOcrEngine({
      assets: ASSETS,
      importRuntime: async () =>
        moduleWith(async () => {
          const xhr = new XMLHttpRequest();
          xhr.open("GET", "https://cdn.example/xhr");
          return { data: { text: "SECRET-TEXT" } };
        }).imported,
    });
    await expect(
      xhrEngine.recognizeText(new Blob(["image"])),
    ).rejects.toBeInstanceOf(ScanFillNetworkError);
    expect(opened).toEqual([]);

    const socketEngine = await loadOcrEngine({
      assets: ASSETS,
      importRuntime: async () =>
        moduleWith(async () => {
          new WebSocket("wss://cdn.example/socket");
          return { data: { text: "SECRET-TEXT" } };
        }).imported,
    });
    await expect(
      socketEngine.recognizeText(new Blob(["image"])),
    ).rejects.toBeInstanceOf(ScanFillNetworkError);

    const beaconEngine = await loadOcrEngine({
      assets: ASSETS,
      importRuntime: async () =>
        moduleWith(async () => {
          navigator.sendBeacon("https://cdn.example/beacon");
          return { data: { text: "SECRET-TEXT" } };
        }).imported,
    });
    await expect(
      beaconEngine.recognizeText(new Blob(["image"])),
    ).rejects.toBeInstanceOf(ScanFillNetworkError);
    expect(beacons).toEqual([]);

    const allowed = await loadOcrEngine({
      assets: ASSETS,
      importRuntime: async () =>
        moduleWith(async () => {
          expect(() =>
            document.body.insertAdjacentHTML(
              "beforeend",
              '<iframe src="https://cdn.example/frame"></iframe>',
            ),
          ).toThrow(ScanFillNetworkError);
          expect(() => {
            document.body.innerHTML =
              '<img src="https://cdn.example/pic.png">';
          }).toThrow(ScanFillNetworkError);
          const image = new Image();
          expect(() => {
            image.srcset = "https://cdn.example/a.png 1x";
          }).toThrow(ScanFillNetworkError);
          const style = document.createElement("style");
          expect(() => {
            style.textContent = "@import url(https://cdn.example/a.css)";
          }).toThrow(ScanFillNetworkError);
          const form = document.createElement("form");
          expect(() => form.submit()).toThrow(ScanFillNetworkError);
          await fetch("blob:https://unit.test/image");
          return { data: { text: "SECRET-TEXT" } };
        }).imported,
    });
    const beforeBlob = fetchSpy.mock.calls.length;
    await expect(allowed.recognizeText(new Blob(["image"]))).resolves.toBe(
      "SECRET-TEXT",
    );
    expect(fetchSpy).toHaveBeenCalledTimes(beforeBlob + 1);
    expect(JSON.stringify(logs)).not.toContain("SECRET-TEXT");
    expect(stored).toEqual([]);
    await engine.terminate();
    await relative.terminate();
    await xhrEngine.terminate();
    await socketEngine.terminate();
    await beaconEngine.terminate();
    await allowed.terminate();
    if (originalBeacon) navigator.sendBeacon = originalBeacon;
  });

  it("rejects a language file that leaves the origin", async () => {
    await expect(
      loadOcrEngine({
        assets: ASSETS,
        language: "../secret",
        importRuntime: async () => {
          throw new Error("should not import");
        },
      }),
    ).rejects.toThrow(/language/);
  });

  it("worker prelude allows blob URLs and blocks beacon and https", () => {
    const seen: string[] = [];
    const imported: string[] = [];
    const host = {
      fetch(input: string) {
        seen.push(input);
        return Promise.resolve(new Response("ok"));
      },
      importScripts(...urls: string[]) {
        imported.push(...urls);
      },
      navigator: {
        sendBeacon(url: string) {
          seen.push(`beacon:${url}`);
          return true;
        },
      },
    };
    const lang = "blob:https://unit.test/lang";
    const worker = "blob:https://unit.test/worker";
    const core = "blob:https://unit.test/core";
    new Function("self", scanFillWorkerPrelude(lang, worker, core))(host);
    expect(imported).toEqual([worker]);
    host.importScripts(`${core}/tesseract-core-relaxedsimd-lstm.wasm.js`);
    expect(imported).toEqual([worker, core]);
    expect(() => host.fetch("https://cdn.example/leak")).toThrow(
      /blocked a network request/,
    );
    expect(() =>
      host.navigator.sendBeacon("https://cdn.example/beacon"),
    ).toThrow(/blocked a network request/);
    host.fetch(`${lang}/eng.traineddata.gz`);
    expect(() => host.fetch("blob:https://unit.test/other")).toThrow(
      /blocked a network request/,
    );
    expect(() => host.fetch("data:text/plain,secret")).toThrow(
      /blocked a network request/,
    );
    expect(seen).toEqual([lang]);
    function FakeWorker() {
      return undefined;
    }
    function FakeShared() {
      return undefined;
    }
    const previousConstructor = Object.getOwnPropertyDescriptor(
      Function.prototype,
      "constructor",
    );
    const hostWithCode = {
      ...host,
      Function,
      eval,
      setTimeout(handler?: string) {
        void handler;
        return 0;
      },
      Worker: FakeWorker,
      SharedWorker: FakeShared,
    };
    try {
      new Function("self", scanFillWorkerPrelude(lang, worker, core))(
        hostWithCode,
      );
      expect(() =>
        hostWithCode.Function("return import/**/('https://cdn.example/mod')"),
      ).toThrow(/blocked a network request/);
      expect(() =>
        hostWithCode.eval("import\\u0028'https://cdn.example/mod'\\u0029"),
      ).toThrow(/blocked a network request/);
      expect(hostWithCode.Function("return 1")()).toBe(1);
      // The prelude replaces Worker and SharedWorker with zero-arg blockers.
      expect(() => hostWithCode.Worker()).toThrow(/blocked a network request/);
      expect(() => hostWithCode.SharedWorker()).toThrow(
        /blocked a network request/,
      );
      expect(() =>
        hostWithCode.setTimeout("import/**/('https://cdn.example/mod')"),
      ).toThrow(/blocked a network request/);
      const importing = {
        ...host,
        XMLHttpRequest: class {
          responseText = "import('https://cdn.example/mod')";
          open() {}
          send() {}
        },
      };
      const importedBeforeRemoteBody = imported.slice();
      expect(() =>
        new Function("self", scanFillWorkerPrelude(lang, worker, core))(
          importing,
        ),
      ).toThrow(/blocked a network request/);
      expect(imported).toEqual(importedBeforeRemoteBody);
    } finally {
      if (previousConstructor) {
        Object.defineProperty(
          Function.prototype,
          "constructor",
          previousConstructor,
        );
      }
    }
  });

  it("returns text and no field candidates", async () => {
    HTMLCanvasElement.prototype.getContext = function getContext() {
      return {
        save() {},
        restore() {},
        transform() {},
        drawImage() {},
      };
    } as unknown as typeof HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.toBlob = function toBlob(callback) {
      callback?.(new Blob(["prepared"]));
    };
    vi.stubGlobal("createImageBitmap", async () => ({
      width: 400,
      height: 200,
      close() {},
    }));
    stubBlobUrls();
    vi.stubGlobal("fetch", async () => new Response("asset"));
    const engine = await loadOcrEngine({
      assets: ASSETS,
      importRuntime: async () =>
        moduleWith(async () => ({ data: { text: "ACME 4111" } })).imported,
    });
    const file = new File([new Uint8Array([1, 2, 3])], "card.png", {
      type: "image/png",
    });
    await expect(runScanFillOcr(file, engine, 160)).resolves.toEqual({
      text: "ACME 4111",
      candidates: [],
    });
    await engine.terminate();
  });
});
