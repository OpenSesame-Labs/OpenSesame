import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { afterAll, beforeAll, test } from "vitest";
import { buildGraph } from "../capability-compose-plugin.mjs";
import {
  compose,
  fakeBundle,
  makeFixtureTree,
} from "./capability-fixtures.mjs";

const tree = { tmpRoot: null, appRoot: null, inventory: null };
beforeAll(() => Object.assign(tree, makeFixtureTree()));
afterAll(() => rmSync(tree.tmpRoot, { recursive: true, force: true }));

test("an empty forwarding file names the owner of the module it stands for", async () => {
  const { main } = await compose(tree, { mode: "selective" });
  const { ctx, bundle } = fakeBundle(tree.appRoot, "");
  const output = bundle();
  const facade = (name, facadeModuleId) => {
    output[`assets/${name}.js`] = {
      ...output["assets/pre-1.js"],
      name,
      isDynamicEntry: true,
      facadeModuleId,
      modules: {},
    };
  };
  facade("core-facade", `${tree.appRoot}/src/lib/pushover.ts`);
  facade("optional-facade", `${tree.appRoot}/src/lib/push.ts`);
  facade(
    "pack-facade",
    "/repo/packages/vault-item-types/src/packs/note.generated.ts",
  );
  const { chunks } = buildGraph(ctx, output, main.__state(), "/OpenSesame/");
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
