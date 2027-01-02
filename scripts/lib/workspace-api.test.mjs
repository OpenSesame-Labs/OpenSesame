import { mkdirSync, mkdtempDisposableSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { expect, it } from "vitest";
import { importedPackages } from "./package-imports.mjs";
import { checkImports } from "./workspace-api.mjs";

const ui = { dir: "apps/ui", name: "@demo/ui" };
const lib = {
  dir: "packages/lib",
  name: "@demo/lib",
  exports: {
    ".": { import: "./main.js" },
    "./tools/*.js": "./src/*.js",
    "./tools/private/*": null,
    "./blocked": null,
  },
};
const check = (source) => checkImports("apps/ui/index.ts", source, [ui, lib]);

it("allows public entries, patterns and local paths, ignoring comments and ordinary strings", () => {
  const source = `
 import "@demo/lib";
 export * from "@demo/lib/tools/a.js";
 import "./src/private";
 const text = "require('@demo/lib/private')";
 // import "@demo/lib/private";
 `;
  expect(check(source)).toEqual([]);
});
it.each([
  'import type { T } from "@demo/lib/internal"',
  'export * from "../../packages/lib/src/helper.js"',
  'import("@demo/lib/tools/private/hidden.js")',
  'require("@demo/lib/blocked")',
  'require("../../node_modules/@demo/lib/internal")',
  'type T = import("@demo/lib/src/internal").T',
  'import lib = require("@demo/lib/hidden")',
  'require.resolve("@demo/lib/tools/../secret.js")',
  "import(`../../packages/lib/src/file.js?raw`)",
])("blocks a private reference in %s", (source) => {
  expect(check(source)).toEqual([
    expect.stringContaining("apps/ui/index.ts:1:"),
  ]);
});

const packages = [
  "examples/app",
  "examples/other",
  "packages/testing",
  "packages/sdk",
].map((dir) => ({ dir, name: `@opensesame/${basename(dir)}` }));
const main = "examples/app/src/main.ts";
const shared = "examples/shared.test-support.ts";
const useTesting = 'import "@opensesame/testing";\n';
const useSdk = 'import "@opensesame/sdk";\n';

function imports(title, files, expected = []) {
  it(title, () => {
    using root = mkdtempDisposableSync(join(tmpdir(), "package-imports-"));
    for (const [path, source] of Object.entries(files)) {
      const file = join(root.path, path);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, source);
    }
    const found = importedPackages(root.path, packages[0], packages);
    expect([...found].sort()).toEqual(expected);
  });
}

imports(
  "a component's own imports count, and unknown packages do not",
  { [main]: `${useSdk}import "@opensesame/unknown";\n` },
  ["@opensesame/sdk"],
);
imports(
  "a shared file that no package owns counts for its importer",
  {
    "examples/app/src/main.test.ts":
      'import { testApp } from "../../shared.test-support.js";\n',
    [shared]:
      'import { check } from "@opensesame/testing";\nimport "./more.js";\n',
    "examples/more.ts": `import "./shared.test-support.js";\n${useSdk}`,
  },
  ["@opensesame/sdk", "@opensesame/testing"],
);
imports("another package's file never lends its imports", {
  [main]: 'import "../../other/src/index.js";\n',
  "examples/other/src/index.ts": useTesting,
});
imports("a shared file nobody imports lends nothing", {
  [main]: "export const a = 1;\n",
  [shared]: useTesting,
});
