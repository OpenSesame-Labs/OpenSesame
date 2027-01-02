import { type JsonObject, isJsonObject } from "@opensesame/os-domain";
import { describe, expect, it } from "vitest";
import { parseCapabilityGraph, resolvePlanAssets } from "./graph.js";
import { decodeGraph, encodeGraph } from "./graph-records.js";

const module = (
  id: string,
  classification: "core" | "shared" | "optional",
  capability: string | null,
  moduleId?: string | null,
) => {
  const record: JsonObject = {
    id,
    classification,
    capability,
    rationale: "documented owner",
    size: 42,
  };
  if (moduleId !== undefined) record.moduleId = moduleId;
  return record;
};

const graph: JsonObject = {
  entries: [{ html: "index.html", capability: null, assets: ["icon.svg"] }],
  chunks: [
    {
      file: "main.js",
      isEntry: true,
      imports: ["shared.js"],
      dynamicImports: ["mixed.js", "on-demand.js"],
      modules: [
        module("apps/pages/src/main.ts", "core", null),
        module("bootstrap", "core", null),
      ],
    },
    {
      file: "shared.js",
      modules: [
        module("common", "shared", null),
        module("empty-id", "shared", null, null),
      ],
    },
    {
      file: "mixed.js",
      modules: [
        module("approved", "optional", "a.b", "a.b/runtime"),
        module("other", "optional", "c.d", "c.d/runtime"),
      ],
    },
    {
      file: "on-demand.js",
      onDemand: true,
      modules: [module("package", "optional", "a.b")],
    },
    {
      file: "unknown-url.js",
      imports: ["https://evil.test/x.js"],
      modules: [module("outside", "optional", "x.y")],
    },
  ],
};

function legacyProjection(wire: JsonObject): JsonObject {
  const {
    graphFormat: _format,
    sourceCapabilities: _capabilities,
    sourceRationales: _rationales,
    sourcePaths: _paths,
    ...legacy
  } = wire;
  const chunks = legacy.chunks;
  if (!Array.isArray(chunks)) throw new Error("bad fixture");
  return {
    ...legacy,
    chunks: chunks.map((chunk) => {
      if (!isJsonObject(chunk)) throw new Error("bad fixture");
      const { sourceModules: _sources, ...projected } = chunk;
      return projected;
    }),
  };
}

function parsedGraph(value: JsonObject) {
  const parsed = parseCapabilityGraph(value);
  if (!parsed) throw new Error("graph rejected");
  return parsed;
}

function plan(value: JsonObject, ids: string[]) {
  return resolvePlanAssets(parsedGraph(value), ids);
}

describe("capability graph source records", () => {
  it("reconstructs every record without losing module ids, classifications or provenance", () => {
    const wire = encodeGraph(graph);
    expect(decodeGraph(JSON.parse(JSON.stringify(wire)))).toEqual(graph);
    expect(JSON.stringify(encodeGraph(graph))).toBe(JSON.stringify(wire));
    expect(wire.graphFormat).toBe("opensesame-capability-graph/2");
  });

  it("gives deployed workers and the current worker the same plans, including denials and on-demand files", () => {
    const wire = encodeGraph(graph);
    for (const ids of [
      [],
      ["a.b/runtime"],
      ["c.d/runtime"],
      ["a.b/runtime", "c.d/runtime"],
      ["unknown.cap/runtime"],
      ["x.y/runtime"],
    ]) {
      expect(plan(legacyProjection(wire), ids)).toEqual(plan(graph, ids));
      expect(plan(wire, ids)).toEqual(plan(graph, ids));
    }
    expect(plan(wire, ["a.b/runtime"])).toEqual({
      ok: true,
      files: ["icon.svg", "main.js", "mixed.js", "shared.js"],
    });
    expect(plan(wire, ["unknown.cap/runtime"])).toEqual({
      ok: false,
      unknown: ["unknown.cap/runtime"],
    });
  });

  it("rejects damaged tables, changed ownership, missing format and future formats", () => {
    const wire = encodeGraph(graph);
    const copy = () => JSON.parse(JSON.stringify(wire));
    const invalidIndex = copy();
    invalidIndex.chunks[0].sourceModules[0][2] = 999999;
    const invalidPath = copy();
    invalidPath.chunks[0].sourceModules[0][0][0] = 999999;
    const duplicatePaths = copy();
    duplicatePaths.sourcePaths.push(duplicatePaths.sourcePaths[0]);
    const alteredOwner = copy();
    alteredOwner.chunks[2].modules[0].classification = "shared";
    const missingFormat = copy();
    delete missingFormat.graphFormat;
    const future = copy();
    future.graphFormat = "opensesame-capability-graph/3";
    const missingProvenance = copy();
    missingProvenance.chunks[0].sourceModules[0].pop();
    for (const damaged of [
      invalidIndex,
      invalidPath,
      duplicatePaths,
      alteredOwner,
      missingFormat,
      future,
      missingProvenance,
    ]) {
      expect(decodeGraph(damaged)).toBeNull();
      expect(parseCapabilityGraph(damaged)).toBeNull();
    }
  });

  it("refuses to discard unrecognized source fields during encoding", () => {
    const extended = structuredClone(graph);
    const chunks = extended.chunks;
    if (!Array.isArray(chunks) || !isJsonObject(chunks[0]))
      throw new Error("bad fixture");
    const records = chunks[0].modules;
    if (!Array.isArray(records) || !isJsonObject(records[0]))
      throw new Error("bad fixture");
    records[0].unexpected = "must not disappear";
    expect(() => encodeGraph(extended)).toThrow(
      "Invalid capability source record",
    );
  });
});

const core = { classification: "core", capability: null };
const shared = { classification: "shared", capability: null };
const optional = (capability: string) => ({
  classification: "optional",
  capability,
});
const wallet = optional("wallet.spending");

function chunk(name: string, owner: JsonObject, extra: JsonObject = {}) {
  return { file: `assets/${name}.js`, modules: [owner], ...extra };
}

function facadeFiles(moduleIds: string[]) {
  function lazy(name: string, facadeOwner: JsonObject, onDemand = false) {
    const target = chunk(name, facadeOwner, { onDemand });
    const file = `assets/${name}-facade.js`;
    const facade = {
      file,
      modules: [],
      facadeOwner,
      imports: [target.file],
      onDemand,
    };
    return [facade, target] as const;
  }
  const pairs = [
    lazy("start", core),
    lazy("share", optional("vault.sharing")),
    lazy("wallet", wallet),
    lazy("pack", core, true),
  ];
  const unowned = { file: "assets/unowned.js", modules: [] };
  const dynamicImports = [
    ...pairs.map(([facade]) => facade.file),
    unowned.file,
  ];
  const main = chunk("main", core, { isEntry: true, dynamicImports });
  const chunks = [main, ...pairs.flat(), unowned];
  const result = plan({ entries: [], chunks }, moduleIds);
  if (!result.ok) throw new Error("The plan was refused");
  return result.files;
}

it("saves the forwarding file a core lazy import names, not only its target", () => {
  expect(facadeFiles([])).toEqual([
    "assets/main.js",
    "assets/start-facade.js",
    "assets/start.js",
  ]);
});

it("saves an optional capability's forwarding file only once it is approved", () => {
  const files = facadeFiles(["vault.sharing/runtime"]);
  expect(files).toContain("assets/share-facade.js");
  expect(files).toContain("assets/share.js");
  expect(files).not.toContain("assets/wallet-facade.js");
  expect(files).not.toContain("assets/wallet.js");
});

it("leaves on-demand and unowned files out of the plan", () => {
  const files = facadeFiles(["vault.sharing/runtime"]);
  expect(files).not.toContain("assets/pack-facade.js");
  expect(files).not.toContain("assets/unowned.js");
});

const connections = "connectors.external/runtime";
const nativeModule = "connectors.external/native-sdk";
const coreFiles = ["assets/core.js", "assets/main.js", "shell.svg"];
const connectionFiles = [
  "assets/connections.css",
  "assets/connections.js",
  "assets/shared.js",
];
const nativeAssets = [
  "assets/native-worker.js",
  "onepassword/core.mjs",
  "onepassword/core.wasm",
  "onepassword/LICENSE.txt",
];
const nativeFiles = [
  "assets/native-sdk.js",
  "assets/native-shared.js",
  ...nativeAssets,
];

type Mode = "emitted" | "static" | "exact" | "onlyOnDemand" | "coreOnDemand";

function connectorGraph(mode: Mode = "emitted") {
  const owner = optional("connectors.external");
  const forModule = (moduleId: string) =>
    mode === "exact" ? { ...owner, moduleId } : owner;
  const runtime = chunk("connections", forModule(connections), {
    imports: [
      "assets/shared.js",
      ...(mode === "static" ? ["assets/native-sdk.js"] : []),
    ],
    dynamicImports: ["assets/native-sdk.js"],
    importedCss: ["assets/connections.css"],
  });
  return parsedGraph({
    entries: [{ html: "index.html", capability: null, assets: ["shell.svg"] }],
    chunks: [
      {
        file: "assets/main.js",
        isEntry: true,
        core: true,
        onDemand: mode === "coreOnDemand",
        imports: ["assets/core.js"],
      },
      chunk("core", core),
      ...(mode === "onlyOnDemand" ? [] : [runtime]),
      chunk("shared", shared),
      chunk("native-sdk", forModule(nativeModule), {
        onDemand: true,
        imports: ["assets/native-shared.js"],
        importedAssets: nativeAssets,
      }),
      chunk("native-shared", shared),
      chunk("wallet", wallet, { importedAssets: ["wallet.wasm"] }),
    ],
  });
}

function files(...groups: readonly string[][]) {
  return { ok: true, files: [...coreFiles, ...groups.flat()].sort() };
}

it("keeps on-demand assets outside capability roots with emitted ownership lacking moduleId", () => {
  const emitted = connectorGraph();
  expect(
    emitted.chunks
      .flatMap((chunk) => chunk.modules)
      .every((module) => module.moduleId === null),
  ).toBe(true);
  expect(resolvePlanAssets(emitted, [connections])).toEqual(
    files(connectionFiles),
  );
});
it.each([
  [
    "retains an on-demand static dependency and every owned asset",
    {
      mode: "static",
      ids: [connections],
      expected: files(connectionFiles, nativeFiles),
    },
  ],
  [
    "keeps exact ordinary module ownership without admitting its on-demand dynamic leaf",
    { mode: "exact", ids: [connections], expected: files(connectionFiles) },
  ],
  [
    "recognizes an exact module owned only by an on-demand chunk without rooting it",
    { mode: "exact", ids: [nativeModule], expected: files() },
  ],
  [
    "recognizes emitted capability ownership consisting only of an on-demand chunk",
    { mode: "onlyOnDemand", ids: [connections], expected: files() },
  ],
  [
    "preserves core entry roots even when the entry carries an on-demand tag",
    { mode: "coreOnDemand", ids: [], expected: files() },
  ],
] as const)("%s", (_, { mode, ids, expected }) => {
  expect(resolvePlanAssets(connectorGraph(mode), ids)).toEqual(expected);
});

it("still rejects an unknown module in a mixed request", () => {
  expect(
    resolvePlanAssets(connectorGraph(), [connections, "not.installed/runtime"]),
  ).toEqual({ ok: false, unknown: ["not.installed/runtime"] });
});
it("keeps unrelated capability roots separate and shared static dependencies intact", () => {
  expect(
    resolvePlanAssets(connectorGraph(), ["wallet.spending/runtime"]),
  ).toEqual(files(["assets/wallet.js", "wallet.wasm"]));
  expect(resolvePlanAssets(connectorGraph(), [])).toEqual(files());
});
