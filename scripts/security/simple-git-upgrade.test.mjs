/** Published simple-git advisory regressions; no attacker command is executed. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);
const root = new URL("../..", import.meta.url);
const readJson = (path) => JSON.parse(readFileSync(new URL(path, root)));
const promptfoo = readJson("node_modules/promptfoo/package.json");
const manifest = readJson("package.json");
const lock = readJson("package-lock.json");
// promptfoo has not installed simple-git since 0.126.0. The patched parser remains a direct
// devDependency. A returning simple-git edge must restore the process guard.
const { vulnerabilityCheck } = require("@simple-git/argv-parser");
const parserEntry = require.resolve("@simple-git/argv-parser");
const esmParser = await import(
  pathToFileURL(join(dirname(parserEntry), "index.mjs")).href
);
const rejected = [
  ["push", "--receive-p=not-an-executable"],
  ["push", "--exe=not-an-executable"],
  ["-c", "include.path=/nonexistent/advisory-config", "status"],
  ["-c", "includeIf.gitdir:/tmp/.path=/nonexistent/advisory-config", "status"],
  ["-c", "trailer.review.cmd=not-an-executable", "status"],
];

test("locally hardened parser rejects abbreviated pack flags, includes and trailer command configuration", () => {
  for (const args of rejected)
    assert.ok([...vulnerabilityCheck(args, {})].length > 0, args.join(" "));
});
test("published parser classifies VISUAL as unsafe editor environment", () => {
  assert.ok(
    [...vulnerabilityCheck(["status"], { VISUAL: "not-an-executable" })].some(
      (finding) => finding.category === "allowUnsafeEditor",
    ),
  );
});
test("promptfoo 0.128.0 does not install simple-git", () => {
  assert.equal(promptfoo.version, "0.128.0");
  for (const field of [
    "dependencies",
    "optionalDependencies",
    "peerDependencies",
  ])
    assert.equal(promptfoo[field]?.["simple-git"], undefined, field);
  const installed = Object.keys(lock.packages).filter(
    (path) =>
      path === "node_modules/simple-git" ||
      path.endsWith("/node_modules/simple-git"),
  );
  assert.deepEqual(installed, []);
  assert.equal(manifest.overrides["simple-git"], "4.0.2");
  assert.equal(
    manifest.overrides["@simple-git/argv-parser"],
    "$@simple-git/argv-parser",
  );
});

test("both runtime bundles reject every executable-option prefix without inspecting positional values", () => {
  for (const check of [vulnerabilityCheck, esmParser.vulnerabilityCheck]) {
    for (const [task, options] of [
      ["push", ["--receive-pack", "--exec"]],
      ...["clone", "fetch", "pull", "ls-remote"].map((task) => [
        task,
        ["--upload-pack"],
      ]),
    ]) {
      for (const option of options) {
        for (let length = 3; length <= option.length; length++) {
          const prefix = option.slice(0, length);
          assert.ok(
            check([task, `${prefix}=not-an-executable`], {}).some(
              (finding) => finding.category === "allowUnsafePack",
            ),
            `${task} ${prefix}`,
          );
          assert.ok(
            check([task, prefix, "not-an-executable"], {}).some(
              (finding) => finding.category === "allowUnsafePack",
            ),
            `${task} ${prefix} value`,
          );
        }
      }
    }
    for (const args of [
      ["diff", "--unified=3"],
      ["status", "--untracked-files=all"],
      ["push", "--repo=/nonexistent/local"],
      ["push", "--", "--exec=positional"],
      ["fetch", "--", "--upload-pack=positional"],
    ])
      assert.deepEqual(check(args, {}), [], args.join(" "));
  }
});
