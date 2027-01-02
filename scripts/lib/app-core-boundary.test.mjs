import { describe, expect, it } from "vitest";
import {
  blockingCount,
  findViolations,
  mayUseNode,
  parseImports,
  resolveFromPackage,
} from "./app-core-boundary.mjs";
import {
  RESTRICTED_SEAMS,
  findRestrictedImports,
  resolveSpecifier,
} from "./app-core-seams.mjs";

const OPTIONS = { packageName: "@opensesame/app-core", packageDepth: 2 };

const sources = (entries) => new Map(Object.entries(entries));
const analyze = (entries) => findViolations(sources(entries), OPTIONS);
const imported = (names, path) => `import { ${names} } from "${path}";`;

describe("parseImports", () => {
  it("finds static, re-export, side-effect, dynamic and mocked imports", () => {
    const cases = [
      ['import { a } from "./a.js";', "./a.js", false],
      ['import type { B } from "./b.js";', "./b.js", true],
      ['export { c } from "./c.js";', "./c.js", false],
      ['export type { D } from "./d.js";', "./d.js", true],
      ['import "./e.css";', "./e.css", false],
      ['const f = await import("./f.js");', "./f.js", false],
      ['vi.mock("./g.js", () => ({}));', "./g.js", false],
    ];
    const source = cases.map(([line]) => line).join("\n");
    const expected = cases.map(([, path, typeOnly]) => ({
      specifier: path,
      typeOnly,
    }));
    expect(parseImports(source)).toEqual(expect.arrayContaining(expected));
  });
});

describe("resolveFromPackage", () => {
  const file = "src/lib/x.ts";
  it.each([
    ["./y.js", "src/lib/y.js"],
    ["../host.js", "src/host.js"],
    ["../../scripts/o.mjs", "scripts/o.mjs"],
    ["../../../../apps/pages/public/a.json", "../../apps/pages/public/a.json"],
    ["./y.js?raw", "src/lib/y.js"],
  ])(`${file} + %s → %s`, (specifier, expected) => {
    expect(resolveFromPackage(file, specifier)).toBe(expected);
  });
});

describe("findViolations", () => {
  it("reports escapes, React, Vite env, virtual modules and self-imports", () => {
    const report = analyze({
      "src/lib/a.ts": [
        imported("useState", "react"),
        'import type { ComponentType } from "react";',
        'import profile from "../../../../apps/pages/public/p.json";',
        imported("MODULE_TABLE", "virtual:opensesame-capability-modules"),
        imported("env", "@opensesame/app-core/host.js"),
        "const url = import.meta.env.VITE_X;",
      ].join("\n"),
      "src/lib/b.ts": imported("a", "./a.js"),
    });
    const expectTarget = (edges, path) =>
      expect(edges.map((edge) => edge.to)).toEqual([path]);
    expectTarget(report.react, "react");
    expectTarget(report.reactTypes, "react");
    expect(report.escapes).toEqual([
      {
        from: "src/lib/a.ts",
        to: "apps/pages/public/p.json",
        typeOnly: false,
      },
    ]);
    expectTarget(report.virtual, "virtual:opensesame-capability-modules");
    expectTarget(report.selfImports, "@opensesame/app-core/host.js");
    expect(report.viteEnv).toEqual(["src/lib/a.ts"]);
    expect(blockingCount(report)).toBe(5);
  });

  it("allows repo-level shared data and paths inside the package", () => {
    const report = analyze({
      "src/lib/catalog.ts": [
        'import parity from "../../../../spec/connectors/fnox-parity.json";',
        'const vault = "../../../../tests/fixtures/kdbx/x.kdbx";',
        imported("oracle", "../../scripts/sops-oracle/oracle.mjs"),
        imported("host", "../host.js"),
      ].join("\n"),
    });
    expect(blockingCount(report)).toBe(0);
  });

  // The audit proof checks this literal Map and its sole use by findViolations.
  it("counts test-library React as React", () => {
    const files = new Map([
      [
        "src/lib/c.test.ts",
        'import { waitFor } from "@testing-library/react";',
      ],
    ]);
    expect(findViolations(files, OPTIONS).react).toHaveLength(1);
  });

  it("keeps Node's built-ins in the Node host and tests", () => {
    const report = analyze({
      "src/node/host.ts": imported("homedir", "node:os"),
      "src/lib/a.test.ts": imported("readFileSync", "node:fs"),
      "src/lib/sops/test/fixtures.ts": imported("join", "node:path"),
      "src/lib/vault/store.ts": imported("readFileSync", "node:fs"),
      "src/sandbox/host.ts": imported("createHash", "node:crypto"),
    });
    expect(report.nodeImports.map((edge) => edge.from)).toEqual([
      "src/lib/vault/store.ts",
      "src/sandbox/host.ts",
    ]);
    expect(blockingCount(report)).toBe(2);
  });

  it("knows which paths may use Node", () => {
    expect(mayUseNode("src/node/file-storage.ts")).toBe(true);
    expect(mayUseNode("src/test-host.ts")).toBe(true);
    expect(mayUseNode("src/lib/x.test.ts")).toBe(true);
    expect(mayUseNode("src/lib/kv.ts")).toBe(false);
    expect(mayUseNode("src/browser/host.ts")).toBe(false);
  });
});

const lib = "packages/app-core/src/lib";
const vault = `${lib}/vault`;
const local = "./store-device-key.js";
const internal = "./vault/store-device-key.js";
const external = "@opensesame/app-core/lib/vault/store-device-key.js";
const pageImport = imported("bodyPortOf", external);
const fromPage = "apps/pages/src/x.ts";
const modulePath = `${vault}/store-device-key`;
const find = (entries) => findRestrictedImports(sources(entries));
const allowed = (entries) => expect(find(entries)).toEqual([]);

describe("resolveSpecifier", () => {
  it.each([
    [`${vault}/store-merge.ts`, local, modulePath],
    [`${lib}/device-identity-key.ts`, internal, modulePath],
    [fromPage, external, modulePath],
    [fromPage, "@opensesame/app-core/lib/kv.js", `${lib}/kv`],
    [fromPage, "react", null],
    [fromPage, "@opensesame/vault-core", null],
  ])("%s + %s -> %s", (from, specifier, expected) => {
    expect(resolveSpecifier(from, specifier)).toBe(expected);
  });
});

describe("the seams only the store, the generator and tests may import", () => {
  it("names the three that hand out the open vault's body", () => {
    expect(RESTRICTED_SEAMS).toHaveLength(1);
    expect(RESTRICTED_SEAMS[0].names).toEqual([
      "bodyPortOf",
      "registerBodyPort",
      "installDeviceKeyCarrier",
    ]);
  });

  it("refuses an app, a lib module and a package that import them, by any road", () => {
    const host = `${lib}/device-identity-host.ts`;
    const violations = find({
      "apps/pages/src/lib/x.ts": pageImport,
      [host]: imported("installDeviceKeyCarrier", internal),
      [`${lib}/y.ts`]: `const { registerBodyPort } = await import("${internal}");`,
      "packages/cli/src/z.ts": `import * as seam from "${external}";\nseam.bodyPortOf(store);`,
    });
    expect(violations.map((v) => [v.file, v.names])).toEqual([
      ["apps/pages/src/lib/x.ts", ["bodyPortOf"]],
      [host, ["installDeviceKeyCarrier"]],
      [`${lib}/y.ts`, ["registerBodyPort"]],
      ["packages/cli/src/z.ts", ["bodyPortOf"]],
    ]);
  });

  it("refuses a whole-module re-export", () => {
    const violations = find({
      [`${vault}/index.ts`]: `export * from "${local}";`,
    });
    expect(violations.map((v) => v.names)).toEqual([["*"]]);
  });
});

describe("what the seams leave open", () => {
  it("lets the module, the store that wires it and the vector generator use them", () => {
    const wiring = "bodyPortOf, installDeviceKeyCarrier";
    allowed({
      [`${vault}/store.ts`]: imported(`${wiring}, registerBodyPort`, local),
      [`${modulePath}.ts`]:
        "export function bodyPortOf() {}\nexport function registerBodyPort() {}",
      "apps/pages/scripts/vault-vectors/emit.ts": pageImport,
      [`${vault}/store-boot.ts`]: imported(wiring, local),
    });
  });

  it("lets tests and test support use them", () => {
    const line = imported("bodyPortOf", local);
    allowed({
      [`${vault}/device-key-x.test.ts`]: line,
      [`${lib}/__tests__/x.ts`]: line,
      [`${lib}/tailnet-sync/x.fixture.ts`]: line,
      "apps/pages/src/sections/y.test.tsx": line,
    });
  });

  it("lets everyone import the module's other exports", () => {
    const names = "type VaultBodyPort, levelDeviceKey";
    allowed({
      [`${vault}/store-merge.ts`]: imported(names, local),
      [`${vault}/store-import.ts`]: imported(`${names}, makeBodyPort`, local),
    });
  });

  it("does not mistake the same names from another module for the seam", () => {
    allowed({
      "apps/pages/src/other.ts": imported("bodyPortOf", "./not-the-seam.js"),
    });
  });
});
