import assert from "node:assert/strict";
import fs from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { describe, expect, onTestFinished, test } from "vitest";
import { dependencyRoot } from "./dependency-root.mjs";
import { listNodeModules, mirrorNodeModules } from "./round8-profile-trees.mjs";

function tempRoot() {
  const root = fs.mkdtempSync(join(tmpdir(), "round8-trees-"));
  onTestFinished(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

function write(root, file, text = "") {
  const target = join(root, file);
  fs.mkdirSync(dirname(target), { recursive: true });
  fs.writeFileSync(target, text);
  return target;
}
const writeJson = (root, file, value) =>
  write(root, file, JSON.stringify(value));

function install(root, at, name, manifest, source = "export {};\n") {
  const dir = join(root, at, name);
  writeJson(dir, "package.json", { name, ...manifest });
  write(dir, manifest.main ?? "index.js", source);
  return fs.realpathSync(dir);
}

describe("the copy of a dependency a workspace member resolves", () => {
  const name = "@scope/curves";
  const current = { version: "2.4.0" };
  function workspace() {
    const root = tempRoot();
    const member = writeJson(root, "packages/core/package.json", {
      name: "core",
    });
    const resolve = (pkg = name) =>
      fs.realpathSync(dependencyRoot(member, pkg));
    const hoist = (manifest) => install(root, "node_modules", name, manifest);
    return { root, member, resolve, hoist };
  }

  test("is the member's own copy in an isolated layout", () => {
    const { root, resolve, hoist } = workspace();
    hoist({ version: "2.0.1" });
    const own = install(root, "packages/core/node_modules", name, current);
    expect(resolve()).toBe(own);
  });
  test("is the hoisted copy when the member has none of its own", () => {
    const { resolve, hoist } = workspace();
    const dir = hoist(current);
    expect(resolve()).toBe(dir);
  });
  test("is found through exports that do not publish package.json", () => {
    const { resolve, hoist } = workspace();
    const dir = hoist({
      type: "module",
      exports: { ".": "./index.js", "./nist.js": "./nist.js" },
    });
    expect(resolve()).toBe(dir);
  });
  test("is the package root when the entry sits in a subdirectory", () => {
    const { root, resolve } = workspace();
    const dir = install(root, "node_modules", "plain", {
      main: "dist/esm/index.js",
    });
    writeJson(dir, "dist/esm/package.json", { type: "module" });
    expect(resolve("plain")).toBe(dir);
  });
  test("refuses a dependency the member cannot resolve", () => {
    const { member } = workspace();
    expect(() => dependencyRoot(member, "absent")).toThrow();
  });
});

const hoisted = "node_modules";
const isolated = "apps/pages/node_modules";
const core = "packages/app-core";
function sources() {
  const root = tempRoot();
  writeJson(root, "apps/pages/package.json", { name: "@opensesame/pages" });
  writeJson(root, `${core}/package.json`, {
    name: "@opensesame/app-core",
    exports: { "./*.js": "./src/*.ts" },
  });
  write(root, `${core}/src/host.ts`);
  return root;
}

function withVite(at = hoisted) {
  const root = sources();
  install(root, at, "vite", { main: "index.js" }, "");
  return root;
}

// A relative workspace link follows the copy. An absolute one escapes it.
function linkedTree(at, absolute = false) {
  const root = withVite(at);
  const scope = join(root, at, "@opensesame");
  fs.mkdirSync(scope, { recursive: true });
  const target = join(root, core);
  fs.symlinkSync(
    absolute ? target : relative(scope, target),
    join(scope, "app-core"),
  );
  return root;
}

test("listNodeModules finds the outer node_modules only", () => {
  const root = tempRoot();
  for (const dir of [isolated, "packages/one/node_modules/inner/node_modules"])
    fs.mkdirSync(join(root, dir), { recursive: true });
  const found = listNodeModules(root).map((abs) => relative(root, abs));
  assert.deepEqual(found.sort(), [
    "apps/pages/node_modules",
    "packages/one/node_modules",
  ]);
});

test("a tree whose pages already resolve vite inside it is left alone", () => {
  const from = withVite();
  const to = withVite();
  write(from, "node_modules/vite/extra.js");
  mirrorNodeModules(from, to);
  assert.deepEqual(fs.readdirSync(join(to, "node_modules/vite")).sort(), [
    "index.js",
    "package.json",
  ]);
});

function mirror(at, link) {
  const to = sources();
  mirrorNodeModules(linkedTree(at), to);
  assert.equal(
    fs.realpathSync(join(to, link)),
    fs.realpathSync(join(to, core)),
  );
  return to;
}

test("a hoisted install mirrors, and app-core resolves inside the copy", () => {
  const to = mirror(hoisted, "node_modules/@opensesame/app-core");
  assert.ok(fs.existsSync(join(to, "node_modules/vite/package.json")));
});

test("an isolated install mirrors the member's own node_modules too", () => {
  mirror(isolated, "apps/pages/node_modules/@opensesame/app-core");
});

test("a workspace package that resolves outside the copy is refused", () => {
  const from = linkedTree(hoisted, true);
  const to = sources();
  assert.throws(
    () => mirrorNodeModules(from, to),
    /workspace packages must resolve inside/,
  );
});
