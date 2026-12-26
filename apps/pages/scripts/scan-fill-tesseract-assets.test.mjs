import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { scanFillWorkerPrelude } from "../../../packages/app-core/src/lib/vault/scan-fill/network-guard.ts";
import {
  SCAN_FILL_ASSETS,
  applyScanFillWorkerBytes,
  loadScanFillTesseractAssets,
  setScanFillWorkerPrelude,
} from "./scan-fill-tesseract-assets.mjs";

describe("scan-fill tesseract assets", () => {
  it("loads the pinned on-device files", () => {
    const expected = {
      "scan-fill/eng.traineddata.gz":
        "45b4cb346724ac1774f1c36f42f182b887bcdb28ebe63e6fff90ac41f3fcff91",
      "scan-fill/worker.min.js":
        "576b7df7e3393e137e51849357c9adb53fe7ac1bb69bfa06cf3d61520f182c6d",
      "scan-fill/tesseract-core-simd-lstm.wasm.js":
        "c58b46a4c796c0b8afccf77591d5b875b6896b45d402bbce8caa6f5362447b38",
      "scan-fill/tesseract-core-simd-lstm.wasm":
        "34e8d50cac216427d86bf397d610fdd9f49492539bbcdfbfccc4eda20c810bea",
    };
    const assets = loadScanFillTesseractAssets();
    expect([...assets.keys()].sort()).toEqual(
      Object.values(SCAN_FILL_ASSETS).sort(),
    );
    for (const [name, bytes] of assets) {
      expect(bytes.length).toBeGreaterThan(1000);
      expect(createHash("sha256").update(bytes).digest("hex")).toBe(
        expected[name],
      );
      expect(name.startsWith("scan-fill/")).toBe(true);
    }
  });

  it("is wired into vite and owned as a generated public file", () => {
    const vite = readFileSync(
      new URL("../vite.config.ts", import.meta.url),
      "utf8",
    );
    const ownership = readFileSync(
      new URL("../src/lib/capabilities/ownership.ts", import.meta.url),
      "utf8",
    );
    expect(vite).toContain("scanFillTesseractAssets()");
    expect(vite).toContain("setScanFillWorkerPrelude(");
    expect(vite).toContain("scanFillWorkerPrelude(");
    expect(vite).toContain("loadWorker: false");
    const plugin = readFileSync(
      new URL("./scan-fill-tesseract-assets.mjs", import.meta.url),
      "utf8",
    );
    expect(plugin).toContain("workerPreludeFor");
    expect(plugin).toContain("served(fileName, source)");
    const raw = Buffer.from("worker-body");
    setScanFillWorkerPrelude(null);
    expect(
      applyScanFillWorkerBytes(SCAN_FILL_ASSETS.worker, raw, "/OpenSesame/"),
    ).toBe(raw);
    setScanFillWorkerPrelude((publicBase) =>
      scanFillWorkerPrelude(
        `${publicBase}scan-fill`,
        `${publicBase}scan-fill/worker.min.js`,
        `${publicBase}scan-fill/tesseract-core-simd-lstm.wasm.js`,
        { loadWorker: false },
      ),
    );
    const served = applyScanFillWorkerBytes(
      SCAN_FILL_ASSETS.worker,
      raw,
      "/OpenSesame/",
    );
    const text = Buffer.from(served).toString("utf8");
    const head = text.slice(0, text.length - raw.length);
    expect(head.startsWith("/*scan-fill-worker-guard*/")).toBe(true);
    expect(head).not.toContain("loadScript(workerBlob)");
    expect(text.endsWith("worker-body")).toBe(true);
    setScanFillWorkerPrelude(null);
    for (const file of Object.values(SCAN_FILL_ASSETS)) {
      expect(ownership).toContain(`"${file}"`);
    }
  });

  it("installs tesseract with scripts ignored and does not phone home at runtime", () => {
    const npmrc = readFileSync(new URL("../../../.npmrc", import.meta.url), "utf8");
    expect(npmrc).toContain("ignore-scripts=true");
    const pkg = JSON.parse(
      readFileSync(
        new URL("../../../node_modules/tesseract.js/package.json", import.meta.url),
        "utf8",
      ),
    );
    expect(pkg.scripts.postinstall).toContain("opencollective-postinstall");
    const worker = readFileSync(
      new URL(
        "../../../node_modules/tesseract.js/dist/worker.min.js",
        import.meta.url,
      ),
      "utf8",
    );
    expect(worker).not.toContain("opencollective.com");
  });
});
