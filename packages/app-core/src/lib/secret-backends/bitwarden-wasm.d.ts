declare module "@bitwarden/sdk-wasm/bitwarden_wasm_bg.js" {
  export { BitwardenClient, LogLevel } from "@bitwarden/sdk-wasm";
  export function __wbg_set_wasm(exports: WebAssembly.Exports): void;
}
declare module "@bitwarden/sdk-wasm/bitwarden_wasm_bg.wasm?url" {
  const url: string;
  export default url;
}
/** Vite asset URL for the on-device PDF417 reader (scan to fill); not a network address. */
declare module "zxing-wasm/reader/zxing_reader.wasm?url" {
  const url: string;
  export default url;
}
/** Vite asset URLs for the on-device OCR (scan to fill); bundled files, not network addresses. */
declare module "tesseract.js/dist/worker.min.js?url" {
  const url: string;
  export default url;
}
declare module "tesseract.js-core/tesseract-core-simd-lstm.wasm.js?url" {
  const url: string;
  export default url;
}
declare module "@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz?url" {
  const url: string;
  export default url;
}
