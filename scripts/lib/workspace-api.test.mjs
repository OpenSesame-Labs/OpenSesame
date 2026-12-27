import { expect, it } from "vitest";
import { checkImports } from "./workspace-api.mjs";

const workspaces = [
  { dir: "apps/ui", name: "@demo/ui" },
  {
    dir: "packages/lib",
    name: "@demo/lib",
    exports: {
      ".": { import: "./main.js" },
      "./tools/*.js": "./src/*.js",
      "./tools/private/*": null,
      "./blocked": null,
    },
  },
];
const check = (source) => checkImports("apps/ui/index.ts", source, workspaces);

it("allows public entries, patterns and local paths, ignoring comments and ordinary strings", () => {
  expect(
    check(`
 import "@demo/lib";
 export * from "@demo/lib/tools/a.js";
 import "./src/private";
 const text = "require('@demo/lib/private')";
 // import "@demo/lib/private";
 `),
  ).toEqual([]);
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
