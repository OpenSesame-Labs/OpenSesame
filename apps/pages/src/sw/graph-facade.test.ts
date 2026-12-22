import type { JsonObject } from "@opensesame/os-domain";
import { expect, it } from "vitest";
import { parseCapabilityGraph, resolvePlanAssets } from "./graph.js";

const lazy = (name: string, owner: JsonObject, onDemand = false) => [
  {
    file: `assets/${name}-facade.js`,
    modules: [],
    facadeOwner: owner,
    imports: [`assets/${name}.js`],
    onDemand,
  },
  { file: `assets/${name}.js`, modules: [owner], onDemand },
];
const core = { classification: "core", capability: null };
const approved = { classification: "optional", capability: "vault.sharing" };
const refused = { classification: "optional", capability: "wallet.spending" };

function plan(moduleIds: string[]) {
  const graph = parseCapabilityGraph({
    entries: [],
    chunks: [
      {
        file: "assets/main.js",
        isEntry: true,
        modules: [core],
        dynamicImports: [
          "assets/start-facade.js",
          "assets/share-facade.js",
          "assets/wallet-facade.js",
          "assets/pack-facade.js",
          "assets/unowned.js",
        ],
      },
      ...lazy("start", core),
      ...lazy("share", approved),
      ...lazy("wallet", refused),
      ...lazy("pack", core, true),
      { file: "assets/unowned.js", modules: [] },
    ],
  });
  if (!graph) throw new Error("The graph did not parse");
  const result = resolvePlanAssets(graph, moduleIds);
  if (!result.ok) throw new Error("The plan was refused");
  return result.files;
}

it("saves the forwarding file a core lazy import names, not only its target", () => {
  expect(plan([])).toEqual([
    "assets/main.js",
    "assets/start-facade.js",
    "assets/start.js",
  ]);
});

it("saves an optional capability's forwarding file only once it is approved", () => {
  const files = plan(["vault.sharing/runtime"]);
  expect(files).toContain("assets/share-facade.js");
  expect(files).toContain("assets/share.js");
  expect(files).not.toContain("assets/wallet-facade.js");
  expect(files).not.toContain("assets/wallet.js");
});

it("leaves on-demand and unowned files out of the plan", () => {
  const files = plan(["vault.sharing/runtime"]);
  expect(files).not.toContain("assets/pack-facade.js");
  expect(files).not.toContain("assets/unowned.js");
});
