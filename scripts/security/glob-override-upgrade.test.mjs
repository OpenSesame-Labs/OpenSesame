import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { isString } from "../lib/json-boundary.mjs";

const root = resolve(import.meta.dirname, "../..");
const lock = JSON.parse(readFileSync(join(root, "package-lock.json"), "utf8"));
const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const packageAt = (path) => lock.packages[path];

function lockEntries(name) {
  const marker = "node_modules/";
  return Object.entries(lock.packages).filter(([path, entry]) => {
    const at = path.lastIndexOf(marker);
    const entryName = isString(entry?.name)
      ? entry.name
      : at === -1
        ? undefined
        : path.slice(at + marker.length);
    return entryName === name;
  });
}

function version(value) {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(value));
  assert.ok(match, `unexpected version ${value}`);
  return match.slice(1).map(Number);
}

function compare(left, right) {
  for (let index = 0; index < 3; index++)
    if (left[index] !== right[index]) return left[index] - right[index];
  return 0;
}

function within(value, lowest, highest) {
  const parsed = version(value);
  return (
    compare(parsed, version(lowest)) >= 0 &&
    compare(parsed, version(highest)) <= 0
  );
}

test("every glob and minimatch range resolves to a published release", () => {
  // Stryker's ~10.2.4, Workbox's ^11.0.1 and Promptfoo's exact 14.0.7 admit no
  // fixed release; cve-lite-reviewed-edges.json records all three. Every other
  // consumer declares a range that admits the published fixed release.
  assert.equal(
    manifest.overrides["@stryker-mutator/core"].minimatch,
    "11.0.26",
  );
  for (const range of [
    "glob@^10.0.0",
    "glob@^11.0.1",
    "glob@^13.0.1",
    "glob@^13.0.6",
  ])
    assert.equal(manifest.overrides[range], "15.0.14", range);
  assert.equal(manifest.overrides.promptfoo.glob, "15.0.14");
  const published = packageAt("node_modules/glob");
  assert.equal(published.version, "15.0.14");
  assert.equal(
    published.resolved,
    "https://registry.npmjs.org/glob/-/glob-15.0.14.tgz",
  );
  assert.equal(
    published.integrity,
    "sha512-JkjkvDiWnQ5FkEJrS8ttopgKak3MZMshiBVQBEEiisSdiw1bcE8rGmAz/WkfLXNU9XljJwpWyqvZQIlyg5YTgw==",
  );
  for (const owner of [
    "workbox-build",
    "promptfoo",
    "@modelcontextprotocol/server-filesystem",
    "@stryker-mutator/core",
  ]) {
    assert.equal(
      packageAt(`node_modules/${owner}/node_modules/glob`),
      undefined,
      owner,
    );
    assert.equal(
      packageAt(`node_modules/${owner}/node_modules/minimatch`)?.version ??
        "11.0.26",
      "11.0.26",
      owner,
    );
  }
});

test("no glob or minimatch copy is inside the GHSA-3g3m, GHSA-w4g8, GHSA-g3hv, GHSA-3924 or GHSA-p9q2 ranges", () => {
  const globs = lockEntries("glob");
  const minimatches = lockEntries("minimatch");
  assert.ok(globs.length > 0 && minimatches.length > 0);
  for (const [path, entry] of globs) {
    // GHSA-w4g8 covers every range GHSA-c2rc, GHSA-hp5p and GHSA-ph72 name.
    assert.equal(within(entry.version, "9.0.0", "15.0.13"), false, path);
  }
  for (const [path, entry] of minimatches) {
    assert.equal(within(entry.version, "7.0.0", "11.0.0"), false, path);
    assert.equal(within(entry.version, "11.0.6", "11.0.9"), false, path);
    assert.equal(within(entry.version, "11.0.0", "11.0.24"), false, path);
  }
});

// testcontainers 12.2.3 packs with tar-stream and no longer installs Archiver.
// If any of these returns, restore its glob and minimatch behavior tests too.
test("Archiver and its glob consumers are not installed", () => {
  for (const name of ["archiver", "archiver-utils", "readdir-glob"]) {
    assert.deepEqual(lockEntries(name), [], name);
    assert.equal(manifest.overrides[name], undefined, name);
  }
});

test("the glob and minimatch backport aliases are gone", () => {
  for (const alias of [
    "glob10-patched",
    "glob11-patched",
    "minimatch9-patched",
    "minimatch11-patched",
  ]) {
    assert.equal(manifest.devDependencies[alias], undefined, alias);
    assert.equal(packageAt(`node_modules/${alias}`), undefined, alias);
  }
  for (const key of ["archiver-utils", "workbox-build", "minimatch@^9.0.4"])
    assert.equal(manifest.overrides[key], undefined, key);
  for (const tuple of [
    "glob@10.5.0",
    "glob@11.1.0",
    "minimatch@9.0.9",
    "minimatch@11.0.9",
  ])
    assert.equal(manifest.patchedDependencies[tuple], undefined, tuple);
  const published = packageAt("node_modules/minimatch");
  assert.equal(published.version, "11.0.26");
  assert.equal(
    published.resolved,
    "https://registry.npmjs.org/minimatch/-/minimatch-11.0.26.tgz",
  );
});
