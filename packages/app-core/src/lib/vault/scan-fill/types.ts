/**
 * On-device scan-to-fill. A PDF417 AAMVA barcode on a US driving licence
 * becomes field candidates before OCR. ICAO 9303 MRZ lines in recognized
 * text become field candidates. Other text is mapped with per-type
 * heuristics when the scan names that type.
 */

import type { FieldValue } from "@opensesame/vault-item-types";

export type ScanFillConfidence = "high" | "low";

export type ScanFillFieldCandidate = Readonly<{
  fieldId: string;
  value: FieldValue;
  confidence: ScanFillConfidence;
}>;

export type ScanFillResult = Readonly<{
  text: string;
  /** Fields recovered from a barcode or from structured text such as an MRZ. */
  candidates: readonly ScanFillFieldCandidate[];
}>;

/** Item types whose MRZ this pass can fill. */
export type ScanFillMrzTypeId = "passport" | "identity-document";

/**
 * A loaded recognizer. `terminate` stops the worker and revokes blob URLs
 * created while spawning it.
 */
export type OcrEngine = Readonly<{
  recognizeText(blob: Blob): Promise<string>;
  terminate(): Promise<void>;
}>;

/** Same-origin files the worker may load. Never an http(s) URL. */
export type ScanFillAssetPaths = Readonly<{
  workerPath: string;
  /** A single `*.wasm.js` core. A directory would fetch every SIMD build. */
  corePath: string;
  /** Directory, no trailing slash: `${langPath}/eng.traineddata.gz`. */
  langPath: string;
}>;

/** Progress from the recognizer. The engine drops these and does not keep text. */
export type ScanFillLogMessage = Readonly<{
  status: string;
  progress: number;
}>;

export type ScanFillWorker = Readonly<{
  recognize(image: Blob): Promise<{ data: { text?: string } }>;
  terminate(): Promise<void>;
}>;

export type ScanFillWorkerOptions = Readonly<{
  workerPath: string;
  corePath: string;
  langPath: string;
  cacheMethod: "none";
  gzip: true;
  workerBlobURL: false;
  /** Drop progress messages. They must not carry the recognized text. */
  logger: (message: ScanFillLogMessage) => void;
}>;

/** The OCR runtime Pages loads with a dynamic import. This package does not name it. */
export type ScanFillOcrModule = Readonly<{
  createWorker: (
    langs: string,
    oem: number,
    options: ScanFillWorkerOptions,
  ) => Promise<ScanFillWorker>;
}>;

export type LoadOcrEngineOptions = Readonly<{
  importRuntime: () => Promise<ScanFillOcrModule>;
  assets: ScanFillAssetPaths;
  language?: string;
}>;

/**
 * What the scan is filling. `typeId` selects the heuristic table. A native
 * `card`, `account`, or `note` uses that table when `typeId` is absent.
 * `fieldId` keeps a single field when the editor scans one input.
 */
export type ScanFillMapContext = Readonly<{
  typeId?: string;
  kind?: string;
  fieldId?: string;
}>;

export type ScanFillPipelineOptions = ScanFillMapContext &
  Readonly<{
    engine: OcrEngine;
    /** Longer edge of the image passed to the recognizer. */
    maxEdgePx?: number;
  }>;
