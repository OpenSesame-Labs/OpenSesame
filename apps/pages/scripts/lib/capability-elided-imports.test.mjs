import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { onTestFinished, test } from "vitest";
import { recordElidedDynamicImports } from "./capability-elided-imports.mjs";
import { baseGraph, chunk, mod } from "./capability-fixtures.mjs";
import { violations } from "./capability-invariants.mjs";
import {
  chunkImports,
  compareGraphToDisk,
  importRecord,
  loadLexer,
} from "./verify-dist-checks.mjs";

const repoRoot = resolve(import.meta.dirname, "../../../..");
const file = "assets/main.js";

async function importsOf(code) {
  const { init, parse } = await loadLexer(repoRoot);
  await init;
  return chunkImports(parse, code, file);
}

async function recordImports(code, graph) {
  const dist = mkdtempSync(join(tmpdir(), "capability-elided-test-"));
  onTestFinished(() => rmSync(dist, { recursive: true, force: true }));
  mkdirSync(join(dist, "assets"));
  writeFileSync(join(dist, file), code);
  await recordElidedDynamicImports(graph, dist, repoRoot);
}

test("records minifier-elided edges without trusting newly injected imports", async () => {
  const code = 'import("./live.js"); import("./injected.js");';
  const dynamicImports = ["assets/live.js", "assets/elided.js"];
  const resources = { imports: [], importedCss: [], importedAssets: [] };
  const graph = {
    entries: [],
    workers: [],
    publicFiles: [],
    assets: [{ file: "assets/live.js" }, { file: "assets/injected.js" }],
    chunks: [{ file, dynamicImports, ...resources }],
  };
  await recordImports(code, graph);
  assert.deepEqual(graph.chunks[0].dynamicImports, ["assets/live.js"]);
  assert.deepEqual(graph.droppedReferences, [
    { from: file, to: "assets/elided.js" },
  ]);
  const disk = {
    entries: [],
    chunks: new Map([[file, await importsOf(code)]]),
    externals: new Map(),
  };
  const findings = [];
  const files = new Set([file, "assets/live.js", "assets/injected.js"]);
  compareGraphToDisk(graph, disk, files, (code) => findings.push(code));
  assert.deepEqual(findings, ["DYNAMIC_EDGE_MISMATCH"]);
});

test("retains declared edges when an import expression cannot be resolved", async () => {
  const graph = { chunks: [{ file, dynamicImports: ["assets/target.js"] }] };
  await recordImports("import(runtimePath);", graph);
  assert.deepEqual(graph.chunks[0].dynamicImports, ["assets/target.js"]);
  assert.equal(graph.droppedReferences, undefined);
});

test("a static import of a capability module is named even when the bundler dropped it", () => {
  const boot = "apps/pages/src/bootstrap/boot.ts";
  const edge = (to) => ({
    from: boot,
    to,
    toCapability: "sharing.drops",
    kind: "static",
    viaTable: false,
  });
  const main = chunk(file, [mod(boot, "core")], { isEntry: true });
  const graph = baseGraph([main], {
    moduleEdges: [
      edge("apps/pages/src/modules/sharing.drops/runtime.ts"),
      // Optional source outside a module directory may be a type or shared helper.
      edge("packages/app-core/src/lib/drops.ts"),
    ],
  });
  for (const mode of ["selective", "hardened"]) {
    const found = violations(graph, new Set(["sharing.drops"]), mode, {
      coreCapabilities: new Set(),
    });
    assert.deepEqual(
      found.map((v) => [v.severity, v.code, v.module, v.capability]),
      [["warning", "CORE_STATIC_MODULE", boot, "sharing.drops"]],
      mode,
    );
  }
});

test("reads static, dynamic and import.meta edges from the installed lexer", async () => {
  const code = [
    'import a from "./static.js";',
    'export * from "./reexport.js";',
    'import("./dynamic.js");',
    "import(`./template.js`);",
    "import(dynamicName);",
    'import "https://cdn.example/x.js";',
    "console.log(import.meta.url, a);",
  ].join("\n");
  const edges = await importsOf(code);
  const sorted = (paths) => [...paths].sort();
  assert.deepEqual(sorted(edges.static), [
    "assets/reexport.js",
    "assets/static.js",
  ]);
  assert.deepEqual(sorted(edges.dynamic), [
    "assets/dynamic.js",
    "assets/template.js",
  ]);
  assert.deepEqual([...edges.external], ["https://cdn.example/x.js"]);
});

test("normalizes both lexer record shapes and refuses unknown ones", () => {
  assert.deepEqual(importRecord({ d: -1, n: "./a.js", s: 1, e: 2 }), {
    kind: "static",
    specifier: "./a.js",
    start: 1,
    end: 2,
  });
  const legacyKind = (d) => importRecord({ d, s: 0, e: 0 }).kind;
  assert.equal(legacyKind(-2), "meta");
  assert.equal(legacyKind(4), "dynamic");
  const range = { specifier: undefined, start: 3, end: 9 };
  const dynamic = importRecord({ type: "dynamic", ...range });
  assert.deepEqual(dynamic, { kind: "dynamic", ...range });
  const meta = { type: "import-meta", specifier: null, start: 0, end: 1 };
  assert.equal(importRecord(meta).specifier, undefined);
  for (const invalid of [{ type: "future", start: 0, end: 0 }, {}]) {
    assert.throws(() => importRecord(invalid));
  }
});
