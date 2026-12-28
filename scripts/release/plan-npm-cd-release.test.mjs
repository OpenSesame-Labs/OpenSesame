import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CD_PREVIEW_DIST_TAG,
  CD_PRODUCTION_DIST_TAG,
  nextCdPrereleaseVersion,
  npmDistTagForPrerelease,
} from "./npm-prerelease-version.mjs";
import { NPM_PUBLISH } from "./npm-publish-names.mjs";
import { planNpmCdRelease } from "./plan-npm-cd-release.mjs";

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
  assert.equal(NPM_PUBLISH.cli.name, "@opensesame-labs/cli");
  assert.equal(NPM_PUBLISH.webPwa.name, "@opensesame-labs/web-pwa");
  assert.match(NPM_PUBLISH.cli.name, /^@opensesame-labs\//);
  assert.match(NPM_PUBLISH.webPwa.name, /^@opensesame-labs\//);
  assert.doesNotMatch(NPM_PUBLISH.cli.name, /^@opensesame\//);
  assert.equal(Object.keys(NPM_PUBLISH.cli.bin)[0], "opensesame");
  assert.equal(Object.keys(NPM_PUBLISH.webPwa.bin)[0], "opensesame-pages");
});

for (const [releaseName, versions, expected] of [
  ["cli", [], "0.0.0-alpha.0"],
  ["web-pwa", ["0.0.0-alpha.0"], "0.0.0-alpha.1"],
]) {
  test(`${releaseName} CD plan publishes ${expected} with its own tag prefix`, () => {
    const plan = planNpmCdRelease({
      npmPackageName: `@opensesame-labs/${releaseName}`,
      sha: "916d491d83d1889bc2b6bc8b13c2eff09cf704fa",
      tagPrefix: `${releaseName}-v`,
      releaseName,
      npmVersions: versions,
    });
    assert.equal(plan.version, expected);
    assert.equal(plan.npmDistTag, "alpha");
    assert.equal(plan.tag, `${releaseName}-v${expected}`);
  });
}
