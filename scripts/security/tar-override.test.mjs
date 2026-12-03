import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";

const root = resolve(import.meta.dirname, "../..");
const lock = JSON.parse(readFileSync(join(root, "package-lock.json"), "utf8"));
const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));

// Advisories such as GHSA-7c32-79xj-j3jp are fixed only in tar >= 8.0.2.
// cmake-js still declares tar ^7.5.6; without this override npm nests that
// line, and dependency review rejects the new vulnerable copy.
const PATCHED = "8.1.0";

test("tar is pinned to the patched 8.1.0 release everywhere", () => {
  assert.equal(manifest.devDependencies.tar, PATCHED);
  assert.equal(manifest.overrides.tar, PATCHED);
  const copies = Object.entries(lock.packages).filter(
    ([path, entry]) =>
      path === "node_modules/tar" ||
      path.endsWith("/node_modules/tar") ||
      entry.name === "tar",
  );
  assert.ok(copies.length > 0);
  for (const [path, entry] of copies)
    assert.equal(entry.version, PATCHED, path);
});
