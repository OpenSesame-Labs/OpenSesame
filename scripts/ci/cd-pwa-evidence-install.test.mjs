import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { evidenceManifest, verifyInstall } from "./cd-pwa-evidence-install.mjs";

const read = (name) =>
  JSON.parse(readFileSync(new URL(`../../${name}`, import.meta.url), "utf8"));
const root = read("package.json");
const lock = read("package-lock.json");

test("selects only pinned browser and screenshot tools", () => {
  assert.deepEqual(
    Object.keys(evidenceManifest("smoke", root, lock).dependencies),
    ["playwright-core"],
  );
  assert.deepEqual(
    Object.keys(evidenceManifest("proof", root, lock).dependencies),
    ["playwright-core", "@playwright/test", "sharp"],
  );
  assert.throws(() => evidenceManifest("unknown", root, lock), /Expected/);
  assert.throws(
    () =>
      evidenceManifest(
        "smoke",
        { devDependencies: { "playwright-core": "latest" } },
        lock,
      ),
    /inconsistent/,
  );
});

test("rejects missing, extra, or mismatched installed packages", () => {
  const manifest = evidenceManifest("smoke", root, lock);
  const path = "node_modules/playwright-core";
  const entry = lock.packages[path];
  const packages = { [path]: entry };
  verifyInstall({ packages }, lock, manifest);
  assert.throws(
    () => verifyInstall({ packages: {} }, lock, manifest),
    /Missing/,
  );
  assert.throws(
    () =>
      verifyInstall(
        { packages: { ...packages, "node_modules/extra": entry } },
        lock,
        manifest,
      ),
    /differs/,
  );
  for (const field of ["integrity", "version", "resolved"])
    assert.throws(
      () =>
        verifyInstall(
          { packages: { [path]: { ...entry, [field]: "changed" } } },
          lock,
          manifest,
        ),
      /differs/,
    );
});
