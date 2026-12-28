import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import {
  evidenceLock,
  evidenceManifest,
  linkPagesProof,
  verifyInstall,
} from "./cd-pwa-evidence-install.mjs";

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

test("prunes unrelated packages and preserves nested and native pins", () => {
  const select = (mode) =>
    evidenceLock(evidenceManifest(mode, root, lock), lock).packages;
  assert.deepEqual(Object.keys(select("smoke")), [
    "",
    "node_modules/playwright-core",
  ]);
  const proof = select("proof");
  for (const path of [
    "node_modules/sharp/node_modules/detect-libc",
    "node_modules/@img/sharp-linux-x64",
    "node_modules/@img/sharp-libvips-linux-x64",
    "node_modules/playwright",
  ]) {
    assert.ok(proof[path]);
    assert.deepEqual(proof[path], lock.packages[path]);
  }
  assert.ok(!proof["node_modules/detect-libc"]);
  assert.ok(!proof["node_modules/vite"]);
  assert.throws(
    () => evidenceLock({ dependencies: { absent: "1" } }, lock),
    /Missing locked/,
  );
});

test("the isolated screenshot install resolves local Pages helpers", (t) => {
  const root = mkdtempSync(join(tmpdir(), "proof-pages-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const load = createRequire(join(root, "capture.mjs"));
  linkPagesProof(join(root, "node_modules"));
  const capture = readFileSync(
    new URL("./pwa-profile-proof-capture.mjs", import.meta.url),
    "utf8",
  );
  const helpers = [...capture.matchAll(/from "(@opensesame\/pages\/[^"]+)"/g)];
  assert.ok(helpers.length > 0);
  for (const [, name] of helpers) {
    assert.equal(
      load.resolve(name),
      resolve("apps/pages", name.slice("@opensesame/pages/".length)),
    );
  }
});
