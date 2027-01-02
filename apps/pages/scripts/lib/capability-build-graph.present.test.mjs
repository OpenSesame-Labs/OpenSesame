import assert from "node:assert/strict";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { onTestFinished, test } from "vitest";
import { parseCapabilityGraph, resolvePlanAssets } from "../../src/sw/graph.js";
import { buildGraph } from "../capability-compose-plugin.mjs";
import {
  compose,
  fakeBundle,
  makeFixtureTree,
} from "./capability-fixtures.mjs";
import { parseHtmlEntry } from "./capability-graph.mjs";
import {
  emitWorkerChunks,
  prunePlaceholderAssets,
  workerChunkFor,
} from "./worker-emission.mjs";

const base = "/OpenSesame/";
const htmlFile = "index.html";
const external = "connectors.external";
const shellEntry = (html) => parseHtmlEntry(html, { base, htmlFile });

// Each build owns its public directory and emitted bundle.
async function fixture(html = "<!doctype html><html><body></body></html>") {
  const tree = makeFixtureTree();
  onTestFinished(() => rmSync(tree.tmpRoot, { recursive: true, force: true }));
  const { main } = await compose(tree, { mode: "selective" });
  const { ctx, bundle } = fakeBundle(tree.appRoot, html);
  const output = bundle();
  const graph = (overrides = {}) =>
    buildGraph(ctx, output, { ...main.__state(), ...overrides }, base);
  return { appRoot: tree.appRoot, output, graph };
}

const owned = (...paths) =>
  paths.map((path) => ({ path, capability: external }));

// ADR 0161 uses actual bundle and public directory contents for presence.
test("a public file is present when a plugin emits it or public/ holds it, and absent otherwise", async () => {
  const { appRoot, output, graph } = await fixture();
  const folder = join(appRoot, "public");
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "kept.json"), "{}");
  output["emitted.json"] = { type: "asset", source: "{}" };
  const files = owned("emitted.json", "kept.json", "later.json");
  const { publicFiles } = graph({ publicFiles: files });
  const presence = publicFiles.map(({ file, present }) => [file, present]);
  assert.deepEqual(presence, [
    ["emitted.json", true],
    ["kept.json", true],
    ["later.json", false],
  ]);
});

test("with no app root to look in, presence is unknown, which the gate still treats as present", async () => {
  const { graph } = await fixture();
  const publicFiles = owned("later.json");
  const result = graph({ appRoot: undefined, publicFiles });
  assert.equal(result.publicFiles[0].present, undefined);
});

test("an empty forwarding file names the owner of the module it stands for", async () => {
  const { appRoot, output, graph } = await fixture("");
  const facade = (name, facadeModuleId) => {
    output[`assets/${name}.js`] = {
      ...output["assets/pre-1.js"],
      name,
      isDynamicEntry: true,
      facadeModuleId,
      modules: {},
    };
  };
  facade("core-facade", `${appRoot}/src/lib/pushover.ts`);
  facade("optional-facade", `${appRoot}/src/lib/push.ts`);
  facade(
    "pack-facade",
    "/repo/packages/vault-item-types/src/packs/note.generated.ts",
  );
  const { chunks } = graph();
  const named = (name) => chunks.find((chunk) => chunk.name === name);
  const optional = named("optional-facade");

  assert.equal(named("core-facade").facadeOwner.classification, "core");
  assert.deepEqual(optional.facadeOwner, {
    classification: "optional",
    capability: "notifications.web-push",
  });
  assert.equal(named("core-facade").onDemand, false);
  assert.equal(named("pack-facade").onDemand, true);
  // It holds no code of its own, and a file with code needs no stand-in owner.
  assert.deepEqual(optional.modules, []);
  assert.equal("facadeOwner" in named("main"), false);
});

test("the actual shell's classic schema bootstrap is in the core offline plan", () => {
  const shell = new URL(`../../${htmlFile}`, import.meta.url);
  const source = readFileSync(shell, "utf8");
  const entry = shellEntry(source.replaceAll("%BASE_URL%", base));
  const bootstrap = "browser-schema-config.js";
  assert(entry.assets.includes(bootstrap));
  assert(!entry.scripts.includes(bootstrap));
  const optional = "optional-bootstrap.js";
  const graph = parseCapabilityGraph({
    chunks: [],
    entries: [
      { ...entry, html: htmlFile, capability: null },
      { html: "auth/optional.html", capability: external, assets: [optional] },
    ],
    publicFiles: [{ file: "unrelated.js", capability: null }],
  });
  assert(graph);
  const plan = resolvePlanAssets(graph, []);
  assert(plan.ok);
  assert(plan.files.includes(bootstrap));
  assert(!plan.files.includes(optional));
  assert(!plan.files.includes("unrelated.js"));
});

test("classic shell resources exclude remote scripts and keep module roots separate", () => {
  const entry = shellEntry(
    '<script src="./boot.js"></script><script src="//other.test/x.js"></script><script src="https://other.test/y.js"></script><script type="module" src="./main.js"></script>',
  );
  assert.deepEqual(entry.assets, ["boot.js"]);
  assert.deepEqual(entry.scripts, ["main.js"]);
});

test("retains worker metadata for capability graph consumers", () => {
  const bundle = {};
  const fileName = "assets/worker.js";
  const chunk = { fileName, code: "globalThis.worker = true" };
  const emitted = [];
  const ctx = { emitFile: (file) => emitted.push(file) };
  emitWorkerChunks(ctx, bundle, [chunk], new Map());
  assert.equal(workerChunkFor(bundle, fileName), chunk);
  assert.equal(workerChunkFor({}, fileName), chunk);
  assert.equal(emitted[0].type, "asset");
  assert.equal(emitted[0].source, chunk.code);
});

test("drops only unresolved Rolldown placeholders and leaves other references intact", () => {
  const placeholder = "assets/!~{abc123}~.js";
  const importedAssets = new Set([placeholder, "assets/missing.js"]);
  const host = { type: "chunk", viteMetadata: { importedAssets } };
  prunePlaceholderAssets({ "assets/host.js": host });
  assert.equal(importedAssets.has(placeholder), false);
  assert.equal(importedAssets.has("assets/missing.js"), true);
});
