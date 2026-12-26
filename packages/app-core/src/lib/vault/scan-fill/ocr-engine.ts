/**
 * Load an on-device recognizer. The Tesseract module is injected so this
 * package never statically imports it. Recognition itself may not fetch
 * anything except `blob:` and `data:` URLs.
 */

import { extractStructuredFromText } from "./extract-structured.js";
import { downscaleImageFile } from "./image-prep.js";
import { mapOcrFields } from "./map-fields.js";
import {
  fetchBypassingScanFillGuard,
  hookCreateObjectURL,
  scanFillWorkerPrelude,
  sourceLoadsRemoteModule,
  sourceOpensExfilChannel,
  stripScanFillWorkerGuard,
  withScanFillNetworkGuard,
} from "./network-guard.js";
import {
  aamvaCandidatesFromText,
  decodePdf417FromImage,
  ensurePdf417Reader,
} from "./pdf417-aamva.js";
import type {
  LoadOcrEngineOptions,
  OcrEngine,
  ScanFillAssetPaths,
  ScanFillFieldCandidate,
  ScanFillPipelineOptions,
  ScanFillResult,
  ScanFillWorker,
} from "./types.js";

/** Tesseract LSTM_ONLY. The shipped traineddata is the LSTM integer model. */
const LSTM_ONLY = 1;

const ASSET_ORIGIN = "https://scan-fill.invalid";

/**
 * Reject anything that is not a same-origin path: schemes (`data:`, `file:`,
 * `javascript:`, `blob:`, `http:`), protocol-relative URLs, backslashes,
 * controls, percent-encoding, `..`, and search or hash.
 */
function assetLeavesOrigin(path: string): boolean {
  if (path === "") return true;
  for (let index = 0; index < path.length; index += 1) {
    const code = path.charCodeAt(index);
    if (code <= 0x20 || code === 0x7f) return true;
  }
  if (path.includes("\\") || path.includes("//")) return true;
  if (path.includes("%") || path.includes("..")) return true;
  if (/[?#@]/u.test(path)) return true;
  if (/^[a-z][a-z0-9+.-]*:/iu.test(path)) return true;
  try {
    const url = new URL(path, `${ASSET_ORIGIN}/OpenSesame/`);
    return url.origin !== ASSET_ORIGIN;
  } catch {
    return true;
  }
}

function assertSameOriginAsset(path: string, name: string): void {
  if (assetLeavesOrigin(path)) {
    throw new Error(`${name} must be a same-origin scan-fill path`);
  }
}

function assertAssets(assets: ScanFillAssetPaths): void {
  assertSameOriginAsset(assets.workerPath, "workerPath");
  assertSameOriginAsset(assets.corePath, "corePath");
  assertSameOriginAsset(assets.langPath, "langPath");
  if (!assets.workerPath.endsWith(".js")) {
    throw new Error("workerPath must be the worker script");
  }
  if (!assets.corePath.endsWith(".js")) {
    throw new Error("corePath must be one tesseract-core script");
  }
  if (assets.langPath.endsWith("/")) {
    throw new Error("langPath must not have a trailing slash");
  }
}

type UrlApi = typeof URL;

function isFunction(
  value:
    | UrlApi["createObjectURL"]
    | UrlApi["revokeObjectURL"]
    | null
    | undefined,
): boolean {
  return value instanceof Function;
}

function blobUrlApi(): UrlApi | null {
  const api = globalThis.URL;
  if (!isFunction(api?.createObjectURL) || !isFunction(api?.revokeObjectURL)) {
    return null;
  }
  return api;
}

function revokeBlobUrls(urls: readonly string[]): void {
  const api = blobUrlApi();
  if (!api) return;
  for (const url of urls) {
    if (url.startsWith("blob:")) api.revokeObjectURL(url);
  }
}

type CapturedBlobUrls<T> = {
  readonly value: T;
  readonly urls: string[];
};

type BlobCaptureFrame = {
  readonly urls: string[];
};

/**
 * One capture at a time. Native `await` does not re-enter a
 * `Promise.prototype.then` patch, so overlapping loads cannot each own a
 * frame. The next load waits until this one has finished minting and
 * recording its blob URLs.
 */
let blobCaptureChain: Promise<unknown> = Promise.resolve();

/**
 * Record blob URLs created while `run` is in flight, then put
 * `createObjectURL` back. Loads run one after another so a blob minted after
 * an await still belongs to the load that created it. On failure, revoke
 * only this call's URLs.
 */
async function captureBlobUrls<T>(
  run: () => Promise<T>,
): Promise<CapturedBlobUrls<T>> {
  const previous = blobCaptureChain;
  let release = (): void => {};
  blobCaptureChain = new Promise<void>((resolve) => {
    release = resolve;
  });
  await previous;
  const api = blobUrlApi();
  if (!api) {
    try {
      return { value: await run(), urls: [] };
    } finally {
      release();
    }
  }
  const frame: BlobCaptureFrame = { urls: [] };
  const unhook = hookCreateObjectURL((_object, url) => {
    if (url.startsWith("blob:")) frame.urls.push(url);
  });
  try {
    const value = await run();
    return { value, urls: [...frame.urls] };
  } catch (error) {
    revokeBlobUrls([...frame.urls]);
    throw error;
  } finally {
    unhook();
    release();
  }
}

async function responseText(path: string): Promise<string> {
  try {
    const response = await fetchBypassingScanFillGuard(path, {
      redirect: "manual",
    });
    if (
      !response?.ok ||
      response.type === "opaqueredirect" ||
      response.redirected
    ) {
      throw new Error("not ok");
    }
    return await response.text();
  } catch (error) {
    if (
      error instanceof Error &&
      error.message === "scan-fill worker imports a remote module"
    ) {
      throw error;
    }
    throw new Error(`scan-fill asset failed: ${path}`);
  }
}

/**
 * The recognizer's worker is a separate realm. The main-thread guard does
 * not patch it. `workerBlobURL` stays false and CSP `worker-src` is `'self'`,
 * so production loads the same-origin `worker.min.js`. That file is served
 * with `scanFillWorkerPrelude` prepended (`loadWorker: false`). A test fetch
 * that returns the bare script gets the same prelude as a blob bootstrap:
 * the guard's Worker wrapper spawns it, and the prelude `importScripts` the
 * same-origin worker. Either way the worker realm blocks exfil channels
 * before the image is cloned in.
 *
 * Asset bytes stay hash-pinned. This loader does not rewrite them. It strips
 * a prepended guard and scans the worker body and the core before
 * `createWorker`. `import()`, `sendBeacon`, `WebSocket`, `EventSource`,
 * `RTCPeerConnection`, `serviceWorker`, `AsyncFunction`, `new Image`, and
 * element constructors that can navigate are refused. `fetch` and
 * `XMLHttpRequest` stay, because the core script GETs its wasm. `Function`
 * stays, because the pinned worker uses it and the import scan covers a
 * dynamic import. `MessageChannel` stays in this static scan: the pinned
 * worker probes it inside try/catch. The prelude still replaces it in the
 * worker realm.
 *
 * Start a recognizer. `importRuntime` is the dynamic import Pages performs.
 * The three same-origin assets are fetched once. Calling this does not read
 * a photo.
 */
function assertWorkerSource(source: string): void {
  const body = stripScanFillWorkerGuard(source);
  if (sourceLoadsRemoteModule(body) || sourceOpensExfilChannel(body)) {
    throw new Error("scan-fill worker imports a remote module");
  }
}

export async function loadOcrEngine(
  options: LoadOcrEngineOptions,
): Promise<OcrEngine> {
  assertAssets(options.assets);
  const language = options.language ?? "eng";
  const langFile = `${options.assets.langPath}/${language}.traineddata.gz`;
  assertSameOriginAsset(langFile, "language");
  const imported = await options.importRuntime();
  const workerSource = await responseText(options.assets.workerPath);
  const coreSource = await responseText(options.assets.corePath);
  assertWorkerSource(workerSource);
  assertWorkerSource(coreSource);
  const guardEmbedded = stripScanFillWorkerGuard(workerSource) !== workerSource;
  // No prepended guard in the fetched bytes: retain a bootstrap so `new Worker`
  // of the same-origin path runs the prelude, which then importScripts it.
  const workerBootstrap = guardEmbedded
    ? undefined
    : scanFillWorkerPrelude(
        options.assets.langPath,
        options.assets.workerPath,
        options.assets.corePath,
      );
  await responseText(langFile);
  const { value: worker, urls } = await captureBlobUrls(() =>
    withScanFillNetworkGuard(
      () =>
        imported.createWorker(language, LSTM_ONLY, {
          workerPath: options.assets.workerPath,
          corePath: options.assets.corePath,
          langPath: options.assets.langPath,
          cacheMethod: "none",
          gzip: true,
          workerBlobURL: false,
          logger: () => {},
        }),
      { workerUrl: options.assets.workerPath, workerBootstrap },
    ),
  );
  return engineFromWorker(worker, urls);
}

function engineFromWorker(
  worker: ScanFillWorker,
  blobUrls: readonly string[],
): OcrEngine {
  let stop: Promise<void> | null = null;
  return {
    async recognizeText(blob) {
      if (stop) throw new Error("OCR engine has terminated");
      const result = await withScanFillNetworkGuard(() =>
        worker.recognize(blob),
      );
      return result.data.text ?? "";
    },
    terminate() {
      if (stop) return stop;
      // Assigned before the first await so a second caller shares this stop.
      stop = (async () => {
        try {
          await worker.terminate();
        } finally {
          revokeBlobUrls(blobUrls);
        }
      })();
      return stop;
    },
  };
}

function imageFile(blob: Blob): File {
  if (blob instanceof File) return blob;
  return new File([blob], "scan", {
    type: blob.type === "" ? "image/png" : blob.type,
  });
}

function candidatesFrom(
  text: string,
  typeId: string | undefined,
): readonly ScanFillFieldCandidate[] {
  return extractStructuredFromText(text)
    .hits.filter((hit) => typeId === undefined || hit.typeId === typeId)
    .flatMap((hit) => hit.candidates);
}

const DRIVERS_LICENSE = "drivers-license";

/** Structured hits win on a shared field id. Heuristics fill the rest. */
function mergeCandidates(
  structured: readonly ScanFillFieldCandidate[],
  heuristic: readonly ScanFillFieldCandidate[],
): ScanFillFieldCandidate[] {
  const seen = new Set<string>();
  const merged: ScanFillFieldCandidate[] = [];
  for (const candidate of [...structured, ...heuristic]) {
    if (seen.has(candidate.fieldId)) continue;
    seen.add(candidate.fieldId);
    merged.push(candidate);
  }
  return merged;
}

function focused(
  candidates: readonly ScanFillFieldCandidate[],
  fieldId: string | undefined,
): readonly ScanFillFieldCandidate[] {
  if (!fieldId) return candidates;
  return candidates.filter((candidate) => candidate.fieldId === fieldId);
}

/**
 * A PDF417 AAMVA hit fills a driving licence without OCR. Other item types
 * skip the reader. A miss falls through to recognition. Heuristics run on
 * the barcode text too, and lose to AAMVA on a shared field.
 */
async function barcodeResult(
  blob: Blob,
  options: ScanFillPipelineOptions,
): Promise<ScanFillResult | null> {
  if (options.typeId !== undefined && options.typeId !== DRIVERS_LICENSE) {
    return null;
  }
  // Load the wasm reader before the guard. The same-origin wasm fetch must
  // not run while fetch and WebSocket are blocked, and the photo must not
  // be decoded while they are still open.
  await ensurePdf417Reader();
  let payload: string | null;
  try {
    payload = await withScanFillNetworkGuard(() => decodePdf417FromImage(blob));
  } catch {
    return null;
  }
  if (payload === null) return null;
  const structured = aamvaCandidatesFromText(payload);
  if (structured === null) return null;
  return {
    text: payload,
    candidates: focused(
      mergeCandidates(structured, mapOcrFields(payload, options)),
      options.fieldId,
    ),
  };
}

/**
 * Try a driving-licence barcode, then downscale `blob`, recognize it, and
 * merge MRZ or barcode fields with per-type heuristics. The prepared image
 * and the text are returned to the caller and not stored. `typeId` limits
 * candidates to one item type; `fieldId` limits them to one field.
 */
export async function runScanFillPipeline(
  blob: Blob,
  options: ScanFillPipelineOptions,
): Promise<ScanFillResult> {
  try {
    const barcode = await barcodeResult(blob, options);
    if (barcode) return barcode;
  } catch {
    // A failed barcode read still leaves OCR.
  }
  const maxEdgePx = options.maxEdgePx ?? 1600;
  const prepared = await downscaleImageFile(imageFile(blob), maxEdgePx);
  const text = await options.engine.recognizeText(prepared);
  return {
    text,
    candidates: focused(
      mergeCandidates(
        candidatesFrom(text, options.typeId),
        mapOcrFields(text, options),
      ),
      options.fieldId,
    ),
  };
}

/** Downscale `file` and recognize it, including MRZ candidates when present. */
export async function runScanFillOcr(
  file: File,
  engine: OcrEngine,
  maxEdgePx = 1600,
): Promise<ScanFillResult> {
  return runScanFillPipeline(file, { engine, maxEdgePx });
}
