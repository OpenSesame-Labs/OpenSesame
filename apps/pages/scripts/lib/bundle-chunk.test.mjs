import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { describe, onTestFinished, test } from "vitest";
import { capabilityCompose } from "../capability-compose-plugin.mjs";
import { bundleChunk } from "./bundle-chunk.mjs";
import { makeFixtureTree } from "./capability-fixtures.mjs";
import { lazyLeafChunk } from "./capability-lazy-leaves.mjs";
import { itemTypePackChunk } from "./item-type-pack-chunks.mjs";

const core = "/repo/packages/app-core/src/lib";
const ai = `${core}/command-bar/interpret-generate-object.ts`;
const sdk = `${core}/secret-backends/onepassword-sdk-loader.ts`;
const vendor = "/repo/node_modules/ai/dist/index.mjs";

const matches = [
  ["/repo/node_modules/react/index.js", "react-dom"],
  ["/repo/node_modules/react/jsx-runtime.js", "react-dom"],
  ["/repo/node_modules/react-dom/client.js", "react-dom"],
  ["/repo/node_modules/scheduler/index.js", "react-dom"],
  ["/repo/node_modules/preact/compat/dist/compat.mjs", "react-dom"],
  ["/repo/node_modules/preact/hooks/dist/hooks.mjs", "react-dom"],
  ["/repo/node_modules/react-router/index.js", "react-router"],
  ["/repo/node_modules/react-router-dom/dist/index.js", "react-router"],
  ["/repo/node_modules/react/index.js", "react-dom"],
  ["/repo/node_modules/react/index.js?commonjs-proxy", "react-dom"],
  [`${core}/device-identity-host.ts`, "device-identity-host"],
  ["/repo/src/lib/device-identity-host.ts?worker", "device-identity-host"],
];

test.each(matches)("preserves the existing chunk for %s", (id, expected) => {
  assert.equal(bundleChunk(id), expected);
  assert.equal(bundleChunk(id.replaceAll("/", "\\")), expected);
});

test("retains the original substring and precedence semantics", () => {
  assert.equal(
    bundleChunk("/repo/lib/device-identity-host.tsx"),
    "device-identity-host",
  );
  assert.equal(
    bundleChunk("/node_modules/react-router/node_modules/react/index.js"),
    "react-dom",
  );
  assert.equal(
    bundleChunk("\0virtual:/repo/node_modules/react/index.js"),
    "react-dom",
  );
});

test.each([
  "react",
  "/repo/node_modules/reactive/index.js",
  "/repo/node_modules/react-dom-extra/index.js",
  "/repo/node_modules/scheduler-extra/index.js",
  "/repo/node_modules/react-router-extra/index.js",
  "/repo/src/lib/device-identity.ts",
  "/repo/src/lib/device-inbox.ts",
  "/repo/lib/device-identity-host-extra.ts",
  "/repo/src/main.tsx",
  sdk,
  "/repo/apps/pages/src/modules/networking.tailnet/browser/worker.ts",
  ai,
  vendor,
])("leaves existing capability placement alone for %s", (id) => {
  assert.equal(bundleChunk(id), undefined);
});

test("preserves the local AI and native SDK lazy owner pins", () => {
  const cases = [
    [ai, "support.local-ai", "local-ai-sdk-entry"],
    [vendor, "support.local-ai", "vendor-ai-sdk"],
    [sdk, "connectors.external", "secret-backend-onepassword-sdk"],
  ];
  for (const [id, capability, expected] of cases) {
    assert.equal(bundleChunk(id), undefined);
    assert.equal(
      lazyLeafChunk(id, { classification: "optional", capability }),
      expected,
    );
    assert.equal(
      lazyLeafChunk(id, { classification: "shared", capability: null }),
      undefined,
    );
  }
});

test("the actual capability plugin keeps partition priority and this fallback", async () => {
  const tree = makeFixtureTree();
  onTestFinished(() => rmSync(tree.tmpRoot, { recursive: true, force: true }));
  const [plugin] = capabilityCompose({
    appRoot: tree.appRoot,
    repoRoot: tree.tmpRoot,
    inventory: tree.inventory,
    mode: "selective",
    env: {},
  });
  const config = {
    build: { rollupOptions: { output: { manualChunks: bundleChunk } } },
  };
  await plugin.config(config, { command: "build", mode: "production" });
  const output = config.build.rollupOptions.output;
  const { includeDependenciesRecursively, groups } = output.codeSplitting;
  assert.equal(includeDependenciesRecursively, false);
  const src = `${tree.appRoot}/src`;
  for (const [id, expected] of [
    [`${src}/modules/sharing.drops/runtime.ts`, "cap-sharing.drops"],
    [`${tree.tmpRoot}/node_modules/react/index.js`, "react-dom"],
    [`${src}/lib/device-identity-host.ts`, "device-identity-host"],
    [`${src}/lib/unowned.ts`, undefined],
  ])
    assert.equal(groups[0].name(id), expected, id);
});

describe("item-type pack chunks", () => {
  const root = "/repo/packages/vault-item-types/src";
  test("names one chunk per pack module", () => {
    for (const name of ["wifi", "ssh-key"]) {
      const file = `${root}/packs/${name}.generated.ts`;
      for (const path of [file, file.replaceAll("/", "\\")])
        assert.equal(itemTypePackChunk(path), `item-type-pack-${name}`, path);
    }
  });
  test("leaves the index and the embedded core where they are", () => {
    for (const file of [
      "packs.generated.ts",
      "definitions.generated.ts",
      "packs.ts",
    ])
      assert.equal(itemTypePackChunk(`${root}/${file}`), undefined, file);
  });
});
