/**
 * Pin and emit the on-device OCR files.
 *
 * `eng.traineddata.gz` is the LSTM integer model from
 * `@tesseract.js-data/eng`. The worker script and the single SIMD LSTM core
 * travel with it so `createWorker` never uses a CDN. The build emits them at
 * the public URL `scan-fill/…` (same idea as the 1Password wasm plugin). They
 * are not checked into `public/`.
 *
 * `tesseract.js` declares a postinstall (`opencollective-postinstall`) that
 * phones home. `.npmrc` sets `ignore-scripts=true`, and CI passes
 * `--ignore-scripts`, so that script does not run. Recognition uses these
 * vendored files. `hasInstallScript` does not mean a runtime fetch.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { composeState } from "./lib/capability-compose-state.mjs";

const CAPABILITY = "vault.scan-fill";

export const SCAN_FILL_ASSETS = Object.freeze({
  traineddata: "scan-fill/eng.traineddata.gz",
  worker: "scan-fill/worker.min.js",
  core: "scan-fill/tesseract-core-simd-lstm.wasm.js",
  wasm: "scan-fill/tesseract-core-simd-lstm.wasm",
});

const PINS = Object.freeze({
  tesseract: { name: "tesseract.js", version: "7.0.0" },
  core: { name: "tesseract.js-core", version: "7.0.0" },
  data: { name: "@tesseract.js-data/eng", version: "1.0.0" },
  files: {
    [SCAN_FILL_ASSETS.traineddata]: {
      package: "data",
      relative: "4.0.0_best_int/eng.traineddata.gz",
      bytes: 2952873,
      sha256:
        "45b4cb346724ac1774f1c36f42f182b887bcdb28ebe63e6fff90ac41f3fcff91",
    },
    [SCAN_FILL_ASSETS.worker]: {
      package: "tesseract",
      relative: "dist/worker.min.js",
      bytes: 111307,
      sha256:
        "576b7df7e3393e137e51849357c9adb53fe7ac1bb69bfa06cf3d61520f182c6d",
    },
    [SCAN_FILL_ASSETS.core]: {
      package: "core",
      relative: "tesseract-core-simd-lstm.wasm.js",
      bytes: 3899472,
      sha256:
        "c58b46a4c796c0b8afccf77591d5b875b6896b45d402bbce8caa6f5362447b38",
    },
    [SCAN_FILL_ASSETS.wasm]: {
      package: "core",
      relative: "tesseract-core-simd-lstm.wasm",
      bytes: 2857601,
      sha256:
        "34e8d50cac216427d86bf397d610fdd9f49492539bbcdfbfccc4eda20c810bea",
    },
  },
});

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function packageRoot(spec) {
  const pagesRequire = createRequire(
    new URL("../package.json", import.meta.url),
  );
  if (spec.name === "tesseract.js-core") {
    const tesseractRoot = dirname(
      pagesRequire.resolve("tesseract.js/package.json"),
    );
    const fromTesseract = createRequire(join(tesseractRoot, "package.json"));
    return dirname(fromTesseract.resolve("tesseract.js-core/package.json"));
  }
  return dirname(pagesRequire.resolve(`${spec.name}/package.json`));
}

function assertPackage(root, spec) {
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  if (pkg.name !== spec.name || pkg.version !== spec.version) {
    throw new Error(
      `Unpinned ${spec.name}: expected ${spec.version}, found ${pkg.version}.`,
    );
  }
}

/** Read the pinned files. Throws when a hash or length drifts. */
export function loadScanFillTesseractAssets() {
  const roots = {
    tesseract: packageRoot(PINS.tesseract),
    core: packageRoot(PINS.core),
    data: packageRoot(PINS.data),
  };
  assertPackage(roots.tesseract, PINS.tesseract);
  assertPackage(roots.core, PINS.core);
  assertPackage(roots.data, PINS.data);
  const assets = new Map();
  for (const [fileName, spec] of Object.entries(PINS.files)) {
    const bytes = readFileSync(join(roots[spec.package], spec.relative));
    if (bytes.length !== spec.bytes) {
      throw new Error(
        `${fileName} length ${bytes.length} != pinned ${spec.bytes}`,
      );
    }
    const hash = sha256(bytes);
    if (hash !== spec.sha256) {
      throw new Error(`${fileName} hash ${hash} != pinned ${spec.sha256}`);
    }
    assets.set(fileName, bytes);
  }
  return assets;
}

const CONTENT_TYPES = new Map([
  [SCAN_FILL_ASSETS.traineddata, "application/gzip"],
  [SCAN_FILL_ASSETS.worker, "text/javascript"],
  [SCAN_FILL_ASSETS.core, "text/javascript"],
  [SCAN_FILL_ASSETS.wasm, "application/wasm"],
]);

/**
 * `worker.min.js` is hash-pinned as the raw tesseract file. The dev server
 * and the build prepend `scanFillWorkerPrelude` (`loadWorker: false`) after
 * that check so CSP `worker-src 'self'` still loads a same-origin worker
 * whose realm blocks exfil. `loadScanFillTesseractAssets` stays raw.
 */
let workerPreludeFor = null;

/** Called from vite.config with the app-core prelude builder. */
export function setScanFillWorkerPrelude(build) {
  workerPreludeFor = typeof build === "function" ? build : null;
}

/**
 * Bytes actually served for one pinned file. The worker is the raw pinned
 * script unless `setScanFillWorkerPrelude` installed a prefix.
 */
export function applyScanFillWorkerBytes(file, bytes, base) {
  if (file !== SCAN_FILL_ASSETS.worker || typeof workerPreludeFor !== "function") {
    return bytes;
  }
  const prefix = workerPreludeFor(base);
  if (typeof prefix !== "string" || prefix.length === 0) return bytes;
  const head = prefix.endsWith("\n") ? prefix : `${prefix}\n`;
  return Buffer.concat([Buffer.from(head), bytes]);
}

/**
 * Serve the pinned files in dev and emit them in the build, unless the
 * profile excludes `vault.scan-fill`.
 */
export function scanFillTesseractAssets({
  loadAssets = loadScanFillTesseractAssets,
  ...options
} = {}) {
  let state;
  let base = "/";
  let assets;
  const served = (file, bytes) => applyScanFillWorkerBytes(file, bytes, base);
  return {
    name: "opensesame-scan-fill-tesseract-assets",
    async config(config, { command }) {
      state = await composeState(options, config, command);
      base = config.base ?? "/";
    },
    configureServer(server) {
      if (!state || state.isExcluded(CAPABILITY)) return;
      const pathBase = new URL(
        base,
        "https://opensesame-dev.invalid/",
      ).pathname.replace(/\/?$/, "/");
      const paths = new Map(
        [...CONTENT_TYPES.keys()].map((file) => [`${pathBase}${file}`, file]),
      );
      server.middlewares.use((req, res, next) => {
        const file = paths.get(req.url?.split("?", 1)[0]);
        if (!file || !["GET", "HEAD"].includes(req.method)) return next();
        assets ??= loadAssets();
        res.setHeader("Content-Type", CONTENT_TYPES.get(file));
        res.end(req.method === "HEAD" ? undefined : served(file, assets.get(file)));
      });
    },
    generateBundle() {
      if (!state || state.isExcluded(CAPABILITY)) return;
      assets ??= loadAssets();
      for (const [fileName, source] of assets) {
        this.emitFile({
          type: "asset",
          fileName,
          source: served(fileName, source),
        });
      }
    },
  };
}
