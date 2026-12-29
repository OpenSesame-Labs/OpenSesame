import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { onTestFinished, test } from "vitest";
import { buildGraph } from "../capability-compose-plugin.mjs";
import {
  compose,
  fakeBundle,
  makeFixtureTree,
} from "./capability-fixtures.mjs";

// Every case owns its own public directory and emitted bundle.
async function fixture(html = "<!doctype html><html><body></body></html>") {
  const tree = makeFixtureTree();
  onTestFinished(() => rmSync(tree.tmpRoot, { recursive: true, force: true }));
  const { main } = await compose(tree, { mode: "selective" });
  const { ctx, bundle } = fakeBundle(tree.appRoot, html);
  const output = bundle();
  const graph = (overrides = {}) =>
    buildGraph(
      ctx,
      output,
      { ...main.__state(), ...overrides },
      "/OpenSesame/",
    );
  return { appRoot: tree.appRoot, output, graph };
}

const owned = (...paths) =>
  paths.map((path) => ({ path, capability: "connectors.external" }));

// Whether an owned public file is in the output at the graph gate (ADR 0161):
// a file a plugin emits, or `public/` holds, is; one nothing writes is not.

test("a public file is present when a plugin emits it or public/ holds it, and absent otherwise", async () => {
  const { appRoot, output, graph } = await fixture();
  const folder = join(appRoot, "public");
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "kept.json"), "{}");
  output["emitted.json"] = { type: "asset", source: "{}" };
  const { publicFiles } = graph({
    publicFiles: owned("emitted.json", "kept.json", "later.json"),
  });
  assert.deepEqual(
    publicFiles.map((file) => [file.file, file.present]),
    [
      ["emitted.json", true],
      ["kept.json", true],
      ["later.json", false],
    ],
  );
});

test("with no app root to look in, presence is unknown, which the gate still treats as present", async () => {
  const { graph } = await fixture();
  const { publicFiles } = graph({
    appRoot: undefined,
    publicFiles: owned("later.json"),
  });
  assert.equal(publicFiles[0].present, undefined);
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

  assert.equal(named("core-facade").facadeOwner.classification, "core");
  assert.deepEqual(named("optional-facade").facadeOwner, {
    classification: "optional",
    capability: "notifications.web-push",
  });
  assert.equal(named("core-facade").onDemand, false);
  assert.equal(named("pack-facade").onDemand, true);
  // It holds no code of its own, and a file with code needs no stand-in owner.
  assert.deepEqual(named("optional-facade").modules, []);
  assert.equal("facadeOwner" in named("main"), false);
});
