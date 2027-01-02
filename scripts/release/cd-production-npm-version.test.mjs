import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempDisposable, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  alphaVersionToNextProduction,
  rewritePackageVersionFile,
} from "./cd-production-npm-version.mjs";
import * as release from "./cd-release-meta.mjs";
import * as trunk from "./npm-trunk-publish.mjs";

test("alphaVersionToNextProduction keeps the numeric suffix", () => {
  assert.equal(alphaVersionToNextProduction("0.0.0-alpha.0"), "0.0.0-next.0");
  assert.equal(alphaVersionToNextProduction("0.0.0-alpha.12"), "0.0.0-next.12");
  for (const bad of [
    "0.0.0-next.1",
    "0.0.0-alpha",
    "0.0.0-beta.1",
    "1.0.0",
    "0.0.0-alpha.01",
    "0.0.0-alpha.1.2",
    "",
  ]) {
    assert.throws(() => alphaVersionToNextProduction(bad), /0\.0\.0-alpha\.N/);
  }
  assert.throws(() => alphaVersionToNextProduction(1), /must be a string/);
});

const env = {
  VERSION: "0.0.0-alpha.4",
  NPM_DIST_TAG: "alpha",
  GITHUB_SHA: "abc1234def5678",
  GITHUB_RUN_ID: "4242",
  EXPECTED_VERSION: "0.0.0-alpha.4",
};

const cli = "@opensesame-labs/cli";
const json = async (path) => JSON.parse(await readFile(path, "utf8"));

async function fixture(t) {
  const dir = await mkdtempDisposable(join(tmpdir(), "cd-version-"));
  t.after(() => dir.remove());
  const packagePath = join(dir.path, "package.json");
  const meta = join(dir.path, "release.json");
  const write = (data, indent) =>
    writeFile(packagePath, `${JSON.stringify(data, null, indent)}\n`);
  const check = () => release.checkReleaseMeta(meta, packagePath, env);
  return { packagePath, meta, write, check };
}

test("rewrite updates version in place and keeps the other fields", async (t) => {
  const { packagePath, write } = await fixture(t);
  const bin = { opensesame: "dist/bin.js" };
  await write({ name: cli, version: "0.0.0-alpha.7", bin }, 2);
  const rewrite = () => rewritePackageVersionFile(packagePath);
  assert.equal(await rewrite(), "0.0.0-next.7");
  const parsed = await json(packagePath);
  assert.equal(parsed.version, "0.0.0-next.7");
  assert.equal(parsed.name, cli);
  assert.deepEqual(parsed.bin, bin);
  await assert.rejects(rewrite, /0\.0\.0-alpha\.N/);
});

test("CLI rewrite PACKAGE.json prints the next version", async (t) => {
  const { packagePath, write } = await fixture(t);
  await write({ name: "@opensesame-labs/web-pwa", version: "0.0.0-alpha.3" });
  const script = join(import.meta.dirname, "cd-production-npm-version.mjs");
  const result = spawnSync(process.execPath, [script, "rewrite", packagePath], {
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^version=0\.0\.0-next\.3\n$/u);
  const parsed = await json(packagePath);
  assert.equal(parsed.version, "0.0.0-next.3");
  assert.equal(parsed.name, "@opensesame-labs/web-pwa");
});

test("release metadata freezes version, alpha tag, sha, and run id", () => {
  const metadata = (patch) => release.releaseMetaFromEnv({ ...env, ...patch });
  assert.deepEqual(metadata(), {
    version: "0.0.0-alpha.4",
    npm_dist_tag: "alpha",
    sha: "abc1234def5678",
    run_id: "4242",
  });
  for (const [patch, error] of [
    [{ NPM_DIST_TAG: "latest" }, /refusing dist-tag latest/],
    [{ VERSION: "" }, /missing version/],
  ])
    assert.throws(() => metadata(patch), error);
});

test("check accepts only the staged tree from this run", async (t) => {
  const { meta, write, check } = await fixture(t);
  await release.writeReleaseMeta(meta, env);
  await write({ name: cli, version: env.VERSION });
  assert.equal((await check()).version, env.VERSION);
  assert.equal((await json(meta)).run_id, "4242");
  await write({ version: "0.0.0-alpha.5" });
  await assert.rejects(
    check,
    /staged 0\.0\.0-alpha\.5 != metadata 0\.0\.0-alpha\.4/,
  );
});

test("check rejects a metadata sha or tag from another run", async (t) => {
  const { meta, write, check } = await fixture(t);
  await write({ version: env.VERSION });
  for (const [patch, error] of [
    [{ GITHUB_SHA: "ffffffffffffffff" }, /metadata sha/],
    [{ NPM_DIST_TAG: "next" }, /preview tag must stay alpha/],
  ]) {
    await release.writeReleaseMeta(meta, { ...env, ...patch });
    await assert.rejects(check, error);
  }
});

const version = "0.0.0-alpha.23";
const forbidden = `npm error code E403
npm error 403 403 Forbidden - PUT https://registry.npmjs.org/@opensesame-labs%2fcli - You cannot publish over the previously published versions: 0.0.0-alpha.23.`;

const unauthorized = "npm error 401";
const response = (stderr) => ({ status: stderr ? 1 : 0, stdout: "", stderr });

test("isForbiddenRepublishOfVersion matches trunk CD 403 body", () => {
  const isRepublish = trunk.isForbiddenRepublishOfVersion;
  assert.equal(isRepublish(forbidden, version), true);
  assert.equal(isRepublish(forbidden, "0.0.0-alpha.24"), false);
  assert.equal(isRepublish("npm error 404", version), false);
});

test("classifyNpmPublishResult maps E403 republish to already_published", () => {
  const classify = (message) =>
    trunk.classifyNpmPublishResult(response(message), version);
  assert.equal(classify(forbidden), "already_published");
  assert.equal(classify(""), "published");
  assert.equal(classify(unauthorized), "failed");
});

// Only injected registry operations, including the wait between reads.
function registry(t, views = [], error = forbidden) {
  const input = { packageName: cli, version, distTag: "alpha", cwd: "." };
  const view = t.mock.fn(() => views.shift());
  const publish = t.mock.fn(() => response(error));
  const wait = t.mock.fn();
  const run = () => trunk.npmTrunkPublish(input, { view, publish, wait });
  return { run, view, publish, wait };
}

test("a 403 republish is confirmed even when the registry's read side lags", (t) => {
  const views = [undefined, undefined, undefined, version];
  const { run, wait } = registry(t, views);
  const result = run();
  assert.equal(result.outcome, "already_published");
  assert.equal(result.confirmAfter403, version);
  assert.equal(wait.mock.callCount(), 2);
  assert.equal(views.length, 0);
});

test("a 403 the registry never confirms is a failure, not a success", (t) => {
  const { run, view } = registry(t);
  assert.throws(run, /already published but registry view got missing/);
  assert.equal(view.mock.callCount(), 7);
});

test("a version already on the registry is never published again", (t) => {
  const { run, publish } = registry(t, [version], "");
  assert.equal(run().outcome, "already_published");
  assert.equal(publish.mock.callCount(), 0);
});

test("any other publish failure still fails", (t) => {
  assert.throws(registry(t, [], unauthorized).run, /npm error 401/);
});
