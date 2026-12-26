import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "vitest";
import { bundleChunk } from "./bundle-chunk.mjs";
import {
  assetFileName,
  chunkFileName,
  chunkName,
  firstLoadGroup,
  mergeable,
  ocrCore,
} from "./lib/code-splitting.mjs";

test("schema initialization remains an evaluated dependency without workers", () => {
  const file = "/x/packages/app-core/src/lib/zod-jitless.ts";
  assert.equal(bundleChunk(file), "schema-csp");
  assert.equal(bundleChunk(file.replaceAll("/", "\\")), "schema-csp");
  assert.equal(bundleChunk(`${file}x`), undefined);
});

test("renderer and router keep their own chunks", () => {
  assert.equal(bundleChunk("/x/node_modules/react-dom/client.js"), "react-dom");
  assert.equal(bundleChunk("/x/node_modules/react/index.js"), "react-dom");
  assert.equal(
    bundleChunk("/x/node_modules/preact/compat/dist/compat.mjs"),
    "react-dom",
  );
  assert.equal(
    bundleChunk("/x/node_modules/preact/hooks/dist/hooks.mjs"),
    "react-dom",
  );
  assert.equal(
    bundleChunk("/x/node_modules/react-router/dist/index.js"),
    "react-router",
  );
});

test("named lazy chunks stay addressable by file name", () => {
  assert.equal(
    bundleChunk("/x/packages/app-core/src/lib/device-identity-host.ts"),
    "device-identity-host",
  );
  assert.equal(
    bundleChunk("/x/node_modules/@noble/curves/ed25519.js"),
    "noble-crypto",
  );
  // Hashes used by bootstrap stay outside the optional curves chunk, for
  // both the legacy /esm/ layout and v2 package-root exports.
  for (const module of ["esm/sha256.js", "sha2.js", "sha3.js", "utils.js"]) {
    assert.equal(
      bundleChunk(`/x/node_modules/@noble/hashes/${module}`),
      undefined,
    );
  }
});

test("peer-trust modules shared by live and sharing graphs share one chunk", () => {
  for (const name of ["handshake", "webcrypto", "peers"]) {
    assert.equal(
      bundleChunk(`/x/packages/app-core/src/lib/peer-trust/${name}.ts`),
      "peer-trust",
    );
  }
  // Bootstrap-imported peer-trust modules are not pulled into the lazy chunk.
  assert.equal(
    bundleChunk("/x/packages/app-core/src/lib/peer-trust/db.ts"),
    undefined,
  );
});

test("reflect-metadata stays a chunk x509 can import before tsyringe", () => {
  assert.equal(
    bundleChunk("/x/node_modules/reflect-metadata/ReflectLite.js"),
    "reflect-metadata",
  );
  assert.equal(
    bundleChunk("/x/node_modules/reflect-metadata/Reflect.js"),
    "reflect-metadata",
  );
  assert.equal(
    bundleChunk(
      "\0/x/node_modules/reflect-metadata/ReflectLite.js?commonjs-module",
    ),
    "reflect-metadata",
  );
  assert.equal(
    bundleChunk("/x/node_modules/@peculiar/x509/build/x509.es.js"),
    "reflect-metadata",
  );
  assert.equal(
    bundleChunk("/x/node_modules/tsyringe/dist/esm2015/index.js"),
    "reflect-metadata",
  );
});

test("windows separators and unmatched modules fall through", () => {
  assert.equal(
    bundleChunk("C:\\x\\node_modules\\react-dom\\client.js"),
    "react-dom",
  );
  assert.equal(bundleChunk("/x/src/main.tsx"), undefined);
});

const graph = {
  "/x/auth/linear.html": ["/x/src/callback.ts"],
  "/x/src/callback.ts": ["/x/src/links.ts"],
  "/x/src/links.ts": ["/x/src/callback.ts"],
};
const api = {
  getModuleInfo: (id) => (graph[id] ? { importedIds: graph[id] } : null),
};

test("the first-load merge leaves a callback page's code where it is", () => {
  const group = firstLoadGroup(
    ["/x/auth/linear.html"],
    (id) => id !== "/x/src/optional.ts",
  );
  assert.equal(group.name("/x/src/app.ts", api), "first-load");
  assert.equal(group.name("/x/src/callback.ts", api), undefined);
  assert.equal(group.name("/x/src/links.ts", api), undefined);
  assert.equal(group.name("/x/src/optional.ts", api), undefined);
  assert.deepEqual(group.tags, ["$initial"]);
});

test("a merge group gives no name when chunk rules are read back", () => {
  const name = chunkName({
    codeSplitting: {
      groups: [
        { name: (id) => (id === "/x/a.ts" ? "a" : undefined) },
        firstLoadGroup([], () => true),
      ],
    },
  });
  assert.equal(name("/x/a.ts", api), "a");
  assert.equal(name("/x/b.ts", api), undefined);
});

test("only a merged chunk loses its list of importers", () => {
  assert.equal(
    chunkFileName({ name: "first-load~main~runtime" }),
    "assets/first-load-[hash].js",
  );
  assert.equal(chunkFileName({ name: "main" }), "assets/[name]-[hash].js");
});

test("the OCR model keeps its name, so Tesseract can build its URL", () => {
  assert.equal(
    assetFileName({ names: ["eng.traineddata.gz"] }),
    "assets/ocr-[hash]/[name][extname]",
  );
  assert.equal(
    assetFileName({ names: ["logo.svg"] }),
    "assets/[name]-[hash][extname]",
  );
  assert.equal(assetFileName({}), "assets/[name]-[hash][extname]");
});

test("the text reader's WebAssembly ships as its own hashed file", () => {
  const core = createRequire(import.meta.url).resolve(
    "tesseract.js-core/tesseract-core-simd-lstm.wasm.js",
  );
  const files = [];
  const context = { emitFile: (file) => `ref${files.push(file)}` };
  const { load, generateBundle } = ocrCore();
  assert.equal(load.call(context, core), null);
  assert.equal(
    load.call(context, `${core}?url`),
    'export default "__VITE_ASSET__ref2__"',
  );
  const [wasm, script] = files;
  assert.match(
    wasm.fileName,
    /^assets\/tesseract-core-simd-lstm-[0-9a-f]{8}\.wasm$/,
  );
  assert.equal(wasm.source.subarray(1, 4).toString(), "asm");
  const name = wasm.fileName.slice("assets/".length);
  assert.equal(script.source.split(`"${name}"`).length, 3);
  assert.ok(!script.source.includes('"tesseract-core-simd-lstm.wasm"'));

  // Offline copies follow these lists, so the script's owner names both files.
  const owner = { importedAssets: new Set(["assets/core.js"]) };
  const other = { importedAssets: new Set(["assets/other.js"]) };
  const bundled = { getFileName: () => "assets/core.js" };
  const bundle = { a: { viteMetadata: owner }, b: { viteMetadata: other } };
  generateBundle.handler.call(bundled, {}, bundle);
  assert.deepEqual(
    [...owner.importedAssets],
    ["assets/core.js", wasm.fileName],
  );
  assert.deepEqual([...other.importedAssets], ["assets/other.js"]);
  assert.throws(() => generateBundle.handler.call(bundled, {}, {}));
});

test("packages, capability modules and checked file names stay put", () => {
  assert.equal(mergeable("/x/packages/app-core/src/lib/routes.ts"), true);
  assert.equal(mergeable("C:\\x\\apps\\pages\\src\\app.ts"), true);
  for (const id of [
    "\0virtual:table",
    "/x/node_modules/preact/dist/preact.mjs",
    "/x/apps/pages/src/modules/sharing.drops/runtime.ts",
    "/x/apps/pages/src/app.css",
    "/x/packages/catalog/src/areas.json",
    "/x/apps/pages/src/app.ts?worker",
    "/x/packages/app-core/src/ports.ts",
  ])
    assert.equal(mergeable(id), false, id);
});
