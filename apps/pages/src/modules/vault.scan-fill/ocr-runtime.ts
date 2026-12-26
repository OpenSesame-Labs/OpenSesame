/**
 * Lazy on-device OCR entry. Importing this module does not import
 * `tesseract.js`. `loadOcrEngine` does, and only then.
 */

import {
  type OcrEngine,
  type ScanFillAssetPaths,
  type ScanFillOcrModule,
  loadOcrEngine as loadScanFillOcrEngine,
} from "@opensesame/app-core/lib/vault/scan-fill/index.js";

export type {
  OcrEngine,
  ScanFillResult,
} from "@opensesame/app-core/lib/vault/scan-fill/index.js";
export {
  downscaleImageFile,
  runScanFillOcr,
} from "@opensesame/app-core/lib/vault/scan-fill/index.js";

type TesseractModule = {
  createWorker?: ScanFillOcrModule["createWorker"];
  default?: { createWorker?: ScanFillOcrModule["createWorker"] };
};

function adaptTesseract(imported: unknown): ScanFillOcrModule {
  const record = imported as TesseractModule;
  const createWorker = record.createWorker ?? record.default?.createWorker;
  if (!createWorker) {
    throw new Error("tesseract.js did not export createWorker");
  }
  return { createWorker };
}

/** Same-origin paths under the Pages base. No CDN host. */
export function scanFillAssetPaths(baseUrl: string): ScanFillAssetPaths {
  const withSlash = baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`;
  const dir = `${withSlash}scan-fill`;
  return {
    workerPath: `${dir}/worker.min.js`,
    corePath: `${dir}/tesseract-core-simd-lstm.wasm.js`,
    langPath: dir,
  };
}

/** Load the recognizer. The Tesseract package is a dynamic import. */
export function loadOcrEngine(): Promise<OcrEngine> {
  return loadScanFillOcrEngine({
    importRuntime: async () => adaptTesseract(await import("tesseract.js")),
    assets: scanFillAssetPaths(import.meta.env.BASE_URL),
  });
}
