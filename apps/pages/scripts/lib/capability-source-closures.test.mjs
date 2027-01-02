import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "vitest";
import { verifyDist } from "../verify-capability-graph.mjs";
import { baseGraph, chunk, mod } from "./capability-fixtures.mjs";
import { violations } from "./capability-invariants.mjs";
import { lazyLeafChunk } from "./capability-lazy-leaves.mjs";
import { capabilitySourceClosures } from "./capability-source-closures.mjs";

const table = "\0virtual:opensesame-capability-modules";
const root = "apps/pages/src/modules/sharing.live/runtime.ts";
const allowed = "packages/app-core/src/lib/shared-identity-proof.ts";
const foreign = "apps/pages/src/modules/identity.local-iam/runtime.ts";
const capabilities = ["sharing.live", "identity.local-iam"];
const owners = new Map([
  [root, "sharing.live"],
  [allowed, "identity.local-iam"],
  [foreign, "identity.local-iam"],
]);
function classify(id) {
  const capability = owners.get(id) ?? null;
  return { id, classification: capability ? "optional" : "core", capability };
}
const moduleFixture = (id, rationale = "test") => ({
  ...classify(id),
  rationale,
  size: 1,
});

function sharedChunks(prefix, rationale) {
  const shared = chunk(`${prefix}shared.js`, [
    moduleFixture(allowed, rationale),
  ]);
  const live = chunk(`${prefix}live.js`, [moduleFixture(root, rationale)], {
    imports: [shared.file],
  });
  return { live, shared };
}

function closureGraph(chunks, permitted) {
  return baseGraph(chunks, {
    moduleEdges: [
      {
        from: table.slice(1),
        to: root,
        toCapability: "sharing.live",
        kind: "dynamic",
        viaTable: true,
      },
    ],
    capabilitySourceClosures: [
      { module: root, capability: "sharing.live", allowed: permitted },
    ],
  });
}
function mainChunk() {
  return chunk("assets/main.js", [mod("apps/pages/src/main.tsx", "core")], {
    isEntry: true,
  });
}
function errors(graph, enabled = []) {
  return violations(graph, new Set(enabled), "selective").filter(
    (entry) => entry.severity === "error",
  );
}

test("identity authorization UI stays separate from shared pairing crypto", () => {
  const entry = {
    classification: "optional",
    capability: "identity.local-iam",
  };
  for (const name of [
    "cli-authorize-panel",
    "cli-authorize-panel-model",
    "cli-authorize-pairing-form",
    "cli-authorize-pairing-form-model",
    "cli-authorize-paired-panel",
    "cli-authorize-mint-proof",
  ]) {
    assert.equal(
      lazyLeafChunk(
        `/workspace/apps/pages/src/modules/identity.local-iam/${name}.tsx`,
        entry,
      ),
      "cli-app-integration-ui",
    );
  }
});

test("source closures allow transitive static imports, never dynamic imports", () => {
  const info = new Map([
    [table, { dynamicallyImportedIds: [root] }],
    [root, { importedIds: ["helper"], dynamicallyImportedIds: [foreign] }],
    ["helper", { importedIds: [allowed], dynamicallyImportedIds: [] }],
    [allowed, { importedIds: [], dynamicallyImportedIds: [] }],
    [foreign, { importedIds: [], dynamicallyImportedIds: [] }],
  ]);
  assert.deepEqual(
    capabilitySourceClosures({ getModuleInfo: (id) => info.get(id) }, classify),
    [{ module: root, capability: "sharing.live", allowed: [allowed] }],
  );
});

test("a table root permits its real shared imports but rejects grouped foreign code", () => {
  const { live, shared } = sharedChunks("assets/");
  const graph = closureGraph([mainChunk(), live, shared], [allowed]);
  assert.deepEqual(errors(graph, capabilities), []);
  shared.modules.push(moduleFixture(foreign));
  const [leak] = errors(graph, capabilities);
  assert.equal(leak.code, "CAPABILITY_STATIC_FOREIGN_OPTIONAL");
  assert.equal(leak.module, foreign);
  assert.deepEqual(leak.path, ["assets/live.js", "assets/shared.js"]);
});

test("a lazy facade is checked and an absent source closure fails closed", () => {
  const live = chunk("assets/live.js", [moduleFixture(root)]);
  const identity = chunk("assets/identity.js", [moduleFixture(foreign)]);
  const facade = chunk("assets/live-facade.js", [], {
    imports: [identity.file],
  });
  const graph = closureGraph(
    [mainChunk(), live, { ...facade, facadeModuleId: root }, identity],
    [],
  );
  assert.deepEqual(errors(graph)[0].path, [
    "assets/live-facade.js",
    "assets/identity.js",
  ]);
  Reflect.deleteProperty(graph, "capabilitySourceClosures");
  assert.equal(errors(graph)[0].code, "MISSING_CAPABILITY_SOURCE_CLOSURES");
});

async function verifySharedChunk(grouped) {
  const main = chunk("main.js", [], {
    isEntry: true,
    dynamicImports: ["live.js"],
  });
  const { live, shared } = sharedChunks("", "fixture");
  if (grouped) shared.modules.push(moduleFixture(foreign, "fixture"));
  live.isDynamicEntry = true;
  const graph = closureGraph([main, live, shared], [allowed]);
  graph.entries[0].scripts = [main.file];
  const distribution = {
    distributionId: "dist:fixture",
    capabilityIds: capabilities,
    moduleIds: ["sharing.live/runtime"],
    basePath: "/",
  };
  const manifest = {
    ...graph,
    distributionId: distribution.distributionId,
    mode: "selective",
    profile: "fixture",
    coreCapabilities: [],
    assets: [],
    unclassified: [],
  };
  const dist = mkdtempSync(join(tmpdir(), "capability-lazy-closure-"));
  try {
    const files = {
      "index.html": '<script type="module" src="/main.js"></script>',
      "main.js": 'export const load=()=>import("./live.js");',
      "live.js": 'import "./shared.js"; export const runtime={};',
      "shared.js": "export const proof=1;",
      "capability-graph.json": JSON.stringify(manifest),
      "capability-distribution.json": JSON.stringify(distribution),
    };
    for (const [file, content] of Object.entries(files))
      writeFileSync(join(dist, file), content);
    return (await verifyDist({ dist })).report;
  } finally {
    rmSync(dist, { recursive: true, force: true });
  }
}

test("disk verification detects an extra foreign module in a shared lazy chunk", async () => {
  const legitimate = await verifySharedChunk(false);
  assert.equal(legitimate.ok, true);
  const grouped = await verifySharedChunk(true);
  assert.equal(grouped.ok, false);
  const finding = grouped.violations.find(
    (item) => item.code === "CAPABILITY_STATIC_FOREIGN_OPTIONAL",
  );
  assert.equal(finding?.module, foreign);
  assert.equal(finding?.entry, root);
  assert.deepEqual(finding?.path, ["live.js", "shared.js"]);
});
