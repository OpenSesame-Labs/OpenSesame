import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  compareLedger,
  cycles,
  importEdges,
  layeringReport,
} from "./app-core-layering.mjs";
import { findBrowserGlobals, mustBePortable } from "./app-core-portability.mjs";
import { isShippedBrowserSource } from "./browser-shipped-source.mjs";

function files(entries, empty = []) {
  const sources = new Map(Object.entries(entries));
  for (const name of empty) sources.set(`src/${name}.ts`, "");
  return sources;
}

describe("importEdges", () => {
  it("tells static, type-only and lazy imports apart", () => {
    const edges = importEdges(
      files(
        {
          "src/a.ts": `import { b } from "./b.js";
import type { C } from "./c.js";
import { type D } from "./d.js";
export { e } from "./e.js";
const f = await import("./f.js");
type G = import("./g.js").G;
import { t } from "./a.test.js";`,
        },
        ["b", "c", "d", "e", "f", "g", "a.test"],
      ),
    );
    expect(edges.map(({ to, kind }) => `${to}:${kind}`)).toEqual([
      "src/b.ts:static",
      "src/c.ts:type",
      "src/d.ts:type",
      "src/e.ts:static",
      "src/f.ts:dynamic",
      "src/g.ts:type",
    ]);
  });

  it("resolves directory imports to their index", () => {
    const edges = importEdges(
      files({
        "src/a.ts": 'import { x } from "./dir/index.js";',
        "src/dir/index.ts": 'import { a } from "../a.js";',
      }),
    );
    expect(edges.map(({ from, to }) => `${from}>${to}`)).toEqual([
      "src/a.ts>src/dir/index.ts",
      "src/dir/index.ts>src/a.ts",
    ]);
  });
});

describe("cycles", () => {
  it("finds each strongly connected group once", () => {
    const edges = [
      { from: "a", to: "b", kind: "static" },
      { from: "b", to: "a", kind: "static" },
      { from: "b", to: "c", kind: "static" },
      { from: "c", to: "c2", kind: "dynamic" },
      { from: "c2", to: "c", kind: "static" },
    ];
    expect(cycles(edges, ["static"])).toEqual([["a", "b"]]);
    expect(cycles(edges, ["static", "dynamic"])).toEqual([
      ["c", "c2"],
      ["a", "b"],
    ]);
  });
});

describe("layeringReport", () => {
  it("fails static cycles and records the lazy edges that close a loop", () => {
    const report = layeringReport(
      files({
        "src/store.ts": 'import { id } from "./identity.js";',
        "src/identity.ts": 'const s = await import("./store.js");',
        "src/lazy-leaf.ts": 'const x = await import("./leaf.js");',
        "src/leaf.ts": "",
        "src/x.ts": 'import { y } from "./y.js";',
        "src/y.ts": 'import { x } from "./x.js";',
      }),
    );
    expect(report.staticCycles).toEqual([["src/x.ts", "src/y.ts"]]);
    expect(report.lazyCycleEdges).toEqual(["src/identity.ts -> src/store.ts"]);
  });
});

describe("compareLedger", () => {
  it("reports new edges and edges that are gone", () => {
    expect(compareLedger(["a -> b", "c -> d"], ["a -> b", "e -> f"])).toEqual({
      added: ["c -> d"],
      removed: ["e -> f"],
    });
  });
});

describe("findBrowserGlobals", () => {
  const SOURCES = {
    "src/lib/storage.ts": `export const read = () => localStorage.getItem("k");
export const viaGlobal = () => globalThis.sessionStorage;`,
    "src/lib/contract.ts": [
      "export async function digest(bytes: Uint8Array) {",
      '  const url = new URL("https://example.test");',
      '  return [url, await crypto.subtle.digest("SHA-256", bytes), setTimeout];',
      "}",
    ].join("\n"),
    "src/lib/types-only.ts": `export type Credential = PublicKeyCredential;
export function id(credential: PublicKeyCredential): string {
  return credential.id;
}`,
    "src/lib/instance.ts": `export const isCredential = (value: object) =>
  value instanceof PublicKeyCredential;`,
    "src/lib/shadowed.ts": `export function start(Worker: new (url: URL) => object) {
  return new Worker(new URL("./x.worker.ts", import.meta.url));
}`,
  };

  let dir = "";
  let found = [];

  // Builds a TypeScript program with the DOM lib: under a second alone, but on
  // a loaded runner it outlasted the 10s hook default and failed npm run quality.
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "app-core-portability-"));
    mkdirSync(join(dir, "src/lib"), { recursive: true });
    for (const [path, source] of Object.entries(SOURCES))
      writeFileSync(join(dir, path), source);
    writeFileSync(
      join(dir, "tsconfig.json"),
      JSON.stringify({
        compilerOptions: {
          target: "ES2022",
          lib: ["ES2022", "DOM"],
          module: "ESNext",
          moduleResolution: "Bundler",
          strict: true,
          noEmit: true,
          types: [],
        },
        include: ["src"],
      }),
    );
    found = findBrowserGlobals(join(dir, "tsconfig.json"), () => true).map(
      ({ file, name }) => `${file.slice(dir.length + 1)} ${name}`,
    );
  }, 60_000);

  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("reports browser-only globals, bare or through globalThis", () => {
    expect(found).toContain("src/lib/storage.ts localStorage");
    expect(found).toContain("src/lib/storage.ts sessionStorage");
  });

  it("reports a browser interface used as a value", () => {
    expect(found).toContain("src/lib/instance.ts PublicKeyCredential");
  });

  it("allows the runtime contract, type positions and shadowed names", () => {
    const clean = ["contract.ts", "types-only.ts", "shadowed.ts"];
    expect(
      found.filter((row) => clean.some((file) => row.includes(file))),
    ).toEqual([]);
  });
});

describe("mustBePortable", () => {
  it("exempts the browser host, worker entries and tests", () => {
    expect(mustBePortable("src/lib/kv.ts")).toBe(true);
    expect(mustBePortable("src/node/host.ts")).toBe(true);
    expect(mustBePortable("src/browser/host.ts")).toBe(false);
    expect(mustBePortable("src/lib/sops/sops.worker.ts")).toBe(false);
    expect(mustBePortable("src/lib/kv.test.ts")).toBe(false);
    expect(mustBePortable("src/test-host.ts")).toBe(false);
  });
});

it("browser source inspection excludes Node-only test support by the shared boundary", () => {
  for (const path of [
    "src/lib/native-s3-backup.test-support.ts",
    "src/lib/secret-fs/s3-response.test-support.ts",
    "src/lib/provider.test.ts",
    "src/ui/provider.test.tsx",
    "src/lib/provider.spec.mjs",
    "src/lib/__tests__/provider.ts",
    "src/lib/test/provider.ts",
    "src/node/provider.ts",
  ])
    assert.equal(isShippedBrowserSource(path), false, path);
});

it("ordinary browser adapters remain inspected even beside test and Node modules", () => {
  for (const path of [
    "src/lib/native-s3-backup.ts",
    "src/lib/secret-fs/s3-response.ts",
    "src/lib/native-response-json.ts",
    "src/browser/native-transport.ts",
    "src/lib/node-adapter.ts",
    "src/lib/latest/provider.ts",
  ])
    assert.equal(isShippedBrowserSource(path), true, path);
});
