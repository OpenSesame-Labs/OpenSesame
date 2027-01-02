import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import * as evidence from "./cd-pwa-evidence-install.mjs";
import * as pin from "./cd-pwa-proof-sharp-install.mjs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

const rootPackage = JSON.parse(read("../../package.json"));
const lock = JSON.parse(read("../../package-lock.json"));
const browser = "playwright-core";
const browserPath = `node_modules/${browser}`;
const manifest = (mode, pkg = rootPackage) =>
  evidence.evidenceManifest(mode, pkg, lock);

test("install profile proof can consume a prebuilt dist directory", () => {
  const source = read("./pwa-install-profile-proof.mjs");
  assert.match(source, /PWA_PROFILE_PROOF_DIST/);
  assert.match(source, /VERIFY_SKIP_BUILD/);
});

test("cd-pwa-pages-workspace-install runs Pages-only npm ci without install scripts", () => {
  const source = read("./cd-pwa-pages-workspace-install.mjs");
  assert.match(
    source,
    /npm",\s*\[\s*"ci",\s*"--ignore-scripts",\s*"--include-workspace-root",\s*"-w",\s*"@opensesame\/pages",?\s*\]/u,
  );
  assert.doesNotMatch(source, /sharp@/u);
});

test("pinnedSharpVersion matches root package.json override pin", () => {
  const { overrides } = rootPackage;
  assert.match(overrides.sharp, /^\d+\.\d+\.\d+$/u);
  assert.equal(pin.pinnedSharpVersion(), overrides.sharp);
});

test("cd-pwa-proof-sharp-install uses legacy-peer-deps for isolated sharp link", () => {
  const source = read("./cd-pwa-proof-sharp-install.mjs");
  assert.match(source, /--legacy-peer-deps/u);
  assert.match(source, /--prefer-offline/u);
});

test("only a loadable exact sharp pin avoids installation", () => {
  const version = pin.pinnedSharpVersion();
  const matches = (sharp) =>
    pin.hasPinnedSharp(version, () => ({ versions: { sharp } }));
  assert.equal(matches(version), true);
  assert.equal(matches("0.0.0"), false);
  const missing = () => {
    throw new Error("missing binding");
  };
  assert.equal(pin.hasPinnedSharp(version, missing), false);
});

test("selects only pinned browser and screenshot tools", () => {
  const deps = (mode) => Object.keys(manifest(mode).dependencies);
  assert.deepEqual(deps("smoke"), [browser]);
  assert.deepEqual(deps("proof"), [browser, "@playwright/test", "sharp"]);
  assert.throws(() => manifest("unknown"), /Expected/);
  const devDependencies = { [browser]: "latest" };
  assert.throws(() => manifest("smoke", { devDependencies }), /inconsistent/);
});

test("rejects missing, extra, or mismatched installed packages", () => {
  const smoke = manifest("smoke");
  const verify = (packages) =>
    evidence.verifyInstall({ packages }, lock, smoke);
  const entry = lock.packages[browserPath];
  const packages = { [browserPath]: entry };
  verify(packages);
  assert.throws(() => verify({}), /Missing/);
  const extra = { ...packages, "node_modules/extra": entry };
  assert.throws(() => verify(extra), /differs/);
  for (const field of ["integrity", "version", "resolved"]) {
    const changed = { ...entry, [field]: "changed" };
    assert.throws(() => verify({ [browserPath]: changed }), /differs/);
  }
});

test("prunes unrelated packages and preserves nested and native pins", () => {
  const select = (mode) => evidence.evidenceLock(manifest(mode), lock).packages;
  assert.deepEqual(Object.keys(select("smoke")), ["", browserPath]);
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
    () => evidence.evidenceLock({ dependencies: { absent: "1" } }, lock),
    /Missing locked/,
  );
});

test("the isolated screenshot install resolves local Pages helpers", (t) => {
  const root = mkdtempSync(join(tmpdir(), "proof-pages-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const load = createRequire(join(root, "capture.mjs"));
  evidence.linkPagesProof(join(root, "node_modules"));
  const capture = read("./pwa-profile-proof-capture.mjs");
  const helpers = [...capture.matchAll(/from "(@opensesame\/pages\/[^"]+)"/g)];
  assert.ok(helpers.length > 0);
  for (const [, name] of helpers) {
    assert.equal(
      load.resolve(name),
      resolve("apps/pages", name.slice("@opensesame/pages/".length)),
    );
  }
});
