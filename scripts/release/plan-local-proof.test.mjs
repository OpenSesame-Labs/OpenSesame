import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  CD_PREVIEW_DIST_TAG,
  CD_PRODUCTION_DIST_TAG,
  nextCdPrereleaseVersion,
  npmDistTagForPrerelease,
} from "./npm-prerelease-version.mjs";
import { NPM_PUBLISH } from "./npm-publish-names.mjs";
import { formatPlan, planCliRelease } from "./plan-cli-release.mjs";
import { planNpmCdRelease } from "./plan-npm-cd-release.mjs";

const sha = "916d491d83d1889bc2b6bc8b13c2eff09cf704fa";
const alpha = (packageVersion) =>
  planCliRelease({ mode: "alpha", packageVersion, sha: "abcdef0" });

test("nightly plan stamps UTC date and records short sha", () => {
  const plan = planCliRelease({
    mode: "nightly",
    packageVersion: "0.1.0",
    sha,
    stamp: "20261102",
    now: new Date("2026-11-02T12:00:00Z"),
  });
  assert.equal(plan.version, "0.1.0-nightly.20261102");
  assert.equal(plan.tag, "cli-v0.1.0-nightly.20261102");
  assert.equal(plan.shortSha, "916d491");
  assert.equal(plan.npmDistTag, "nightly");
  assert.match(formatPlan(plan), /^version=0\.1\.0-nightly\.20261102/m);
});

test("alpha plan requires a prerelease version in package.json", () => {
  const plan = alpha("0.2.0-alpha.1");
  assert.equal(plan.version, "0.2.0-alpha.1");
  assert.equal(plan.npmDistTag, "alpha");
});

test("alpha plan rejects stable-only versions", () => {
  assert.throws(() => alpha("0.1.0"), /prerelease version/);
});

test("first CD publish is 0.0.0-alpha.0", () => {
  assert.equal(nextCdPrereleaseVersion([]), "0.0.0-alpha.0");
});

test("subsequent CD publishes bump the prerelease counter", () => {
  assert.equal(
    nextCdPrereleaseVersion(["0.0.0-alpha.0", "0.0.0-alpha.2"]),
    "0.0.0-alpha.3",
  );
});

test("npm dist-tag for prereleases is the preid, not latest", () => {
  assert.equal(npmDistTagForPrerelease("0.0.0-alpha.4"), CD_PREVIEW_DIST_TAG);
  assert.equal(CD_PREVIEW_DIST_TAG, "alpha");
  assert.equal(CD_PRODUCTION_DIST_TAG, "next");
  assert.notEqual(CD_PRODUCTION_DIST_TAG, "latest");
  assert.notEqual(CD_PREVIEW_DIST_TAG, "latest");
});

test("published npm names use the @opensesame-labs scope", () => {
  for (const [pkg, name, bin] of [
    [NPM_PUBLISH.cli, "cli", "opensesame"],
    [NPM_PUBLISH.webPwa, "web-pwa", "opensesame-pages"],
  ]) {
    assert.equal(pkg.name, `@opensesame-labs/${name}`);
    assert.match(pkg.name, /^@opensesame-labs\//);
    assert.equal(Object.keys(pkg.bin)[0], bin);
  }
  assert.doesNotMatch(NPM_PUBLISH.cli.name, /^@opensesame\//);
});

for (const [releaseName, versions, expected] of [
  ["cli", [], "0.0.0-alpha.0"],
  ["web-pwa", ["0.0.0-alpha.0"], "0.0.0-alpha.1"],
]) {
  test(`${releaseName} CD plan publishes ${expected} with its own tag prefix`, () => {
    const plan = planNpmCdRelease({
      npmPackageName: `@opensesame-labs/${releaseName}`,
      sha,
      tagPrefix: `${releaseName}-v`,
      releaseName,
      npmVersions: versions,
    });
    assert.equal(plan.version, expected);
    assert.equal(plan.npmDistTag, "alpha");
    assert.equal(plan.tag, `${releaseName}-v${expected}`);
  });
}

test("local proof plans do not query npm for a publish version", () => {
  using root = fs.mkdtempDisposableSync(join(tmpdir(), "npm-proof-version-"));
  const sentinel = join(root.path, "npm-called");
  const npm = join(root.path, "npm");
  const stub = (body) =>
    fs.writeFileSync(npm, `#!/bin/sh\n${body}\n`, {
      mode: 0o755,
    });
  const env = {
    PATH: root.path,
    NPM_PRERELEASE_ID: "beta",
    NPM_PROOF_SENTINEL: sentinel,
  };
  function run(script, ...args) {
    const file = join(import.meta.dirname, `plan-${script}-release.mjs`);
    const argv = [file, ...args, "--sha", "abcdef0"];
    return spawnSync(process.execPath, argv, { env, encoding: "utf8" });
  }
  const planners = [
    (...args) => run("cli", "--mode", "cd", ...args),
    (...args) => run("pages", ...args),
  ];
  stub('printf called > "$NPM_PROOF_SENTINEL"\nexit 99');
  for (const plan of planners) {
    const result = plan("--local-proof");
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /^version=0\.0\.0-alpha\.0$/m);
    assert.equal(fs.existsSync(sentinel), false);
  }
  for (const plan of planners) {
    assert.notEqual(plan().status, 0);
    assert.equal(fs.existsSync(sentinel), true);
    fs.unlinkSync(sentinel);
  }
  stub(`printf '["0.0.0-beta.2"]'`);
  for (const plan of planners) {
    const ordinary = plan();
    assert.equal(ordinary.status, 0, ordinary.stderr);
    assert.match(ordinary.stdout, /^version=0\.0\.0-beta\.3$/m);
  }
  const invalidMode = run("cli", "--mode", "alpha", "--local-proof");
  assert.notEqual(invalidMode.status, 0);
  assert.match(invalidMode.stderr, /--local-proof requires --mode cd/);
});
