import assert from "node:assert/strict";
import { test } from "vitest";
import { bundleChunk } from "./bundle-chunk.mjs";
import {
  chunkFileName,
  chunkName,
  firstLoadGroup,
  gateGroup,
  mergeable,
  sharedEntryGroup,
} from "./lib/code-splitting.mjs";

const lib = "/x/packages/app-core/src/lib";
const vendor = "/x/node_modules";

function placed(expected, ...files) {
  for (const file of files) {
    assert.equal(bundleChunk(file), expected, file);
    const windows = file.replaceAll("/", "\\");
    assert.equal(bundleChunk(windows), expected, windows);
  }
}

test("schema initialization remains an evaluated dependency without workers", () => {
  const file = `${lib}/zod-jitless.ts`;
  placed("schema-csp", file);
  placed(undefined, `${file}x`);
});

test("local inference stays separate from vault bootstrap", () => {
  placed(
    "local-inference",
    `${lib}/model-provider.ts`,
    `${lib}/browser-inference.ts`,
  );
});

test("renderer and router keep their own chunks", () => {
  placed(
    "react-dom",
    `${vendor}/react-dom/client.js`,
    `${vendor}/react/index.js`,
    `${vendor}/preact/compat/dist/compat.mjs`,
    `${vendor}/preact/hooks/dist/hooks.mjs`,
  );
  placed("react-router", `${vendor}/react-router/dist/index.js`);
});

test("named lazy chunks stay addressable by file name", () => {
  placed("device-identity-host", `${lib}/device-identity-host.ts`);
  placed("noble-crypto", `${vendor}/@noble/curves/ed25519.js`);
  // Bootstrap hashes stay outside the lazy chunk in both legacy and v2 layouts.
  for (const module of ["esm/sha256.js", "sha2.js", "sha3.js", "utils.js"])
    placed(undefined, `${vendor}/@noble/hashes/${module}`);
});

test("peer-trust modules shared by live and sharing graphs share one chunk", () => {
  for (const name of ["handshake", "webcrypto", "peers"])
    placed("peer-trust", `${lib}/peer-trust/${name}.ts`);
  placed(undefined, `${lib}/peer-trust/db.ts`);
});

test("reflect-metadata stays a chunk x509 can import before tsyringe", () => {
  const reflect = `${vendor}/reflect-metadata`;
  placed(
    "reflect-metadata",
    `${reflect}/ReflectLite.js`,
    `${reflect}/Reflect.js`,
    `\0${reflect}/ReflectLite.js?commonjs-module`,
    `${vendor}/@peculiar/x509/build/x509.es.js`,
    `${vendor}/tsyringe/dist/esm2015/index.js`,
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

test("callback sharing never mixes dependencies from different pages", () => {
  const imports = {
    main: ["a", "b", "c", "both", "optional", "onlyMain", "bytes"],
    one: ["a", "b", "both", "optional", "onlyCallback", "bytes"],
    worker: ["bytes"],
    two: ["c", "both"],
  };
  const modules = {
    getModuleInfo: (id) => ({
      importedIds: imports[id] ?? [],
      isEntry: id === "worker",
      importers: id === "bytes" ? ["worker"] : [],
    }),
  };
  const group = sharedEntryGroup(
    "main",
    ["one", "two"],
    (id) => id !== "optional",
  );
  const name = (id) => group.name(id, modules);
  assert.equal(name("bytes"), undefined);
  assert.ok(name("a"));
  assert.equal(name("a"), name("b"));
  assert.notEqual(name("a"), name("c"));
  assert.notEqual(name("a"), name("both"));
  for (const id of ["optional", "onlyMain", "onlyCallback", "lazy"])
    assert.equal(name(id), undefined);
});

test("only shared gate imports outside the entry graph can merge", () => {
  const group = gateGroup(
    "gate.tsx",
    ["index.html"],
    (id) => id !== "optional",
  );
  const imports = {
    "index.html": ["boot"],
    boot: ["shared"],
    "gate.tsx": ["shared", "controls", "optional"],
    controls: ["labels"],
  };
  const modules = {
    getModuleInfo: (id) => ({ importedIds: imports[id] ?? [] }),
  };
  for (const id of ["boot", "shared", "gate.tsx", "optional", "lazy"]) {
    assert.equal(group.name(id, modules), undefined);
  }
  assert.equal(group.name("controls", modules), "gate");
  assert.equal(group.name("labels", modules), "gate");
  assert.equal(
    chunkFileName({ name: "gate~controls~labels" }),
    "assets/gate-[hash].js",
  );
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
  // The worker's distribution paths exclude Rolldown's importer separator.
  assert.equal(
    chunkFileName({ name: "entry-3~main~another" }),
    "assets/shared-[hash].js",
  );
  assert.equal(chunkFileName({ name: "main" }), "assets/[name]-[hash].js");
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

test("only the shared document and gate sheets join their own group", () => {
  const chunk = (file) => bundleChunk(`/x/apps/pages/src/${file}.css`);
  assert.equal(chunk("styles"), "startup-styles");
  assert.equal(chunk("components/wordmark"), chunk("sections/vault"));
  assert.equal(chunk("screens/unlock"), "gate-styles");
  assert.equal(chunk("screens/capabilities/capabilities"), "gate-styles");
  assert.equal(chunk("sections/settings/capabilities"), undefined);
  assert.equal(chunk("auth/callback"), undefined);
});

test("the backup factory does not share its adapter with a lazy form", () => {
  placed("azure-backup-adapter", `${lib}/native-azure-secrets-backup.ts`);
  placed(undefined, "/x/apps/pages/src/sections/ConnectionsSection.tsx");
});
