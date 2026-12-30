import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect, onTestFinished, test } from "vitest";
import { importedPackages } from "./package-imports.mjs";

const components = [
  { name: "@opensesame/app", dir: "examples/app" },
  { name: "@opensesame/other", dir: "examples/other" },
  { name: "@opensesame/testing", dir: "packages/testing" },
  { name: "@opensesame/sdk", dir: "packages/sdk" },
];

function imports(files) {
  const root = mkdtempSync(join(tmpdir(), "package-imports-"));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  for (const [path, source] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), source);
  }
  return [...importedPackages(root, components[0], components)].sort();
}

test("a component's own imports count, and unknown packages do not", () => {
  expect(
    imports({
      "examples/app/src/main.ts":
        'import "@opensesame/sdk";\nimport "@opensesame/unknown";\n',
    }),
  ).toEqual(["@opensesame/sdk"]);
});

test("a shared file that no package owns counts for its importer", () => {
  expect(
    imports({
      "examples/app/src/main.test.ts":
        'import { testApp } from "../../shared.test-support.js";\n',
      "examples/shared.test-support.ts":
        'import { check } from "@opensesame/testing";\nimport "./more.js";\n',
      "examples/more.ts":
        'import "./shared.test-support.js";\nimport "@opensesame/sdk";\n',
    }),
  ).toEqual(["@opensesame/sdk", "@opensesame/testing"]);
});

test("another package's file never lends its imports", () => {
  expect(
    imports({
      "examples/app/src/main.ts": 'import "../../other/src/index.js";\n',
      "examples/other/src/index.ts": 'import "@opensesame/testing";\n',
    }),
  ).toEqual([]);
});

test("a shared file nobody imports lends nothing", () => {
  expect(
    imports({
      "examples/app/src/main.ts": "export const a = 1;\n",
      "examples/shared.test-support.ts": 'import "@opensesame/testing";\n',
    }),
  ).toEqual([]);
});
