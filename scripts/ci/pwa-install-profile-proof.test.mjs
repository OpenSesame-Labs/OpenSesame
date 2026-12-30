import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import * as pin from "./cd-pwa-proof-sharp-install.mjs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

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
  const { overrides } = JSON.parse(read("../../package.json"));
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
