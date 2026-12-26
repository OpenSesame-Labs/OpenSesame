export {
  type StructuredScanHit,
  type StructuredScanHits,
  extractStructuredFromText,
} from "./extract-structured.js";
export {
  downscaleImageFile,
  readJpegOrientation,
  scaledSize,
} from "./image-prep.js";
export { mapOcrFields } from "./map-fields.js";
export { mapMrzFields } from "./map-mrz.js";
export { ScanFillNetworkError } from "./network-guard.js";
export {
  loadOcrEngine,
  runScanFillOcr,
  runScanFillPipeline,
} from "./ocr-engine.js";
export {
  aamvaCandidatesFromText,
  decodePdf417FromImage,
  mapAamvaFields,
  parseAamva,
} from "./pdf417-aamva.js";
export type {
  LoadOcrEngineOptions,
  OcrEngine,
  ScanFillAssetPaths,
  ScanFillConfidence,
  ScanFillFieldCandidate,
  ScanFillMapContext,
  ScanFillMrzTypeId,
  ScanFillOcrModule,
  ScanFillPipelineOptions,
  ScanFillResult,
  ScanFillWorker,
  ScanFillWorkerOptions,
} from "./types.js";
