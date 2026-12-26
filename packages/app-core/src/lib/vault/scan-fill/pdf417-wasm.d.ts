/** Vite file-loader URL for the on-device PDF417 reader. Not a network address. */
declare module "zxing-wasm/reader/zxing_reader.wasm?url" {
  const wasmUrl: string;
  export default wasmUrl;
}
