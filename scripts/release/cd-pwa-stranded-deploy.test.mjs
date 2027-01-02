import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempDisposableSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  cdPwaPathFilters,
  evaluateStrandedDeploy,
  gitDiffNameOnly,
  pagesDeployBase,
  parseReleaseManifest,
  releaseJsonUrl,
  strandedDeployNeeded,
} from "./cd-pwa-stranded-deploy.mjs";
import { verifySite, verifySiteEventually } from "./verify-site.mjs";

const origin = "https://opensesame-labs.github.io";
const base = "/OpenSesame/";
const address = "https://opensesame-labs.github.io/OpenSesame/";
const pathFilters = ["apps/pages/**"];
const shaA = "a".repeat(40);
const shaB = "b".repeat(40);
const manifest = {
  format: "opensesame-pages-release",
  version: 1,
  revision: shaA,
  sha256: {
    "index.html": "c".repeat(64),
    "os-runtime-config.json": "d".repeat(64),
  },
};

test("parseReleaseManifest accepts a valid live manifest", () => {
  assert.equal(parseReleaseManifest(JSON.stringify(manifest)), shaA);
});

test("parseReleaseManifest rejects unexpected format", () => {
  const other = JSON.stringify({ format: "other", version: 1, revision: shaA });
  assert.throws(() => parseReleaseManifest(other), /unexpected format/);
});

for (const [reason, githubSha, diff, expected] of [
  ["live revision matches GITHUB_SHA", shaA, null, false],
  ["PWA paths changed since live revision", shaB, "apps/pages/foo.ts\n", true],
  ["only non-PWA paths changed", shaB, "", false],
]) {
  test(`strandedDeployNeeded is ${expected} when ${reason}`, () => {
    const gitRunner = () => {
      if (diff === null) throw new Error("git should not run");
      return diff;
    };
    const needed = strandedDeployNeeded({
      githubSha,
      deployedRevision: shaA,
      pathFilters,
      gitRunner,
    });
    assert.equal(needed, expected);
  });
}

function unexpected() {
  throw new Error("unexpected external call");
}

const env = {
  GITHUB_SHA: shaB,
  PAGES_CANONICAL_ORIGIN: origin,
  CD_PWA_STRANDED_DEPLOYED_REVISION: shaA,
  CD_PWA_STRANDED_DIFF_OUTPUT: "apps/pages/x.ts",
};

test("evaluateStrandedDeploy skips dispatch when this push already triggers cd-pwa", async () => {
  const before = "c".repeat(40);
  const gitRunner = (args) =>
    args.includes(`${before}..${shaB}`) ? "apps/pages/x.ts" : "";
  const result = await evaluateStrandedDeploy(
    { ...env, VITE_BASE: base, GITHUB_EVENT_BEFORE: before },
    { pathFilters, gitRunner, fetchImpl: unexpected },
  );
  assert.equal(result.status, "up-to-date");
  assert.equal(result.deployNeeded, false);
});

test("evaluateStrandedDeploy uses test hooks without network or git", async () => {
  const result = await evaluateStrandedDeploy(env, {
    pathFilters,
    fetchImpl: unexpected,
  });
  assert.equal(result.status, "deploy-needed");
  assert.equal(result.deployNeeded, true);
});

test("releaseJsonUrl respects VITE_BASE under canonical origin", () => {
  assert.equal(releaseJsonUrl(origin, base).href, `${address}release.json`);
  assert.equal(pagesDeployBase(origin, base).href, address);
});

test("cdPwaPathFilters includes apps/pages from cd-pwa.yml", () => {
  const filters = cdPwaPathFilters();
  assert.ok(filters.includes("apps/pages/**"));
});

test("gitDiffNameOnly passes cd-pwa path patterns to git", () => {
  const calls = [];
  const git = (args) => {
    calls.push(args);
    return "packages/app-core/foo.ts";
  };
  gitDiffNameOnly(shaA, shaB, [...pathFilters, "packages/app-core/**"], git);
  const [args] = calls;
  assert.deepEqual(args.slice(0, 4), [
    "diff",
    "--name-only",
    `${shaA}..${shaB}`,
    "--",
  ]);
  assert.ok(args.includes("apps/pages/**"));
});

function site(t) {
  const temp = mkdtempDisposableSync(join(tmpdir(), "verify-site-test-"));
  t.after(temp.remove);
  const directory = temp.path;
  mkdirSync(join(directory, "assets"));
  writeFileSync(join(directory, "index.html"), "current HTML");
  writeFileSync(join(directory, "release.json"), '{"revision":"current"}');
  writeFileSync(join(directory, "assets/main.js"), "current JavaScript");
  writeFileSync(join(directory, ".nojekyll"), "");
  const serve = (name) => new Response(readFileSync(join(directory, name)));
  return {
    serve,
    verify: (fetcher, url = address) =>
      verifySite(directory, url, shaA, fetcher),
    eventually: (fetcher, wait) =>
      verifySiteEventually(directory, address, shaA, { fetcher, wait }),
  };
}

const assetName = (url) => url.pathname.slice(base.length);

test("live verification checks nested application bytes and ignores only the hosting control file", async (t) => {
  const { serve, verify } = site(t);
  const seen = [];
  await verify(async (url, options) => {
    assert.equal(options.redirect, "error");
    assert.equal(options.cache, "no-store");
    assert.equal(url.searchParams.get("candidate"), shaA);
    const name = assetName(url);
    seen.push(name);
    return serve(name);
  });
  assert.deepEqual(seen.sort(), [
    "assets/main.js",
    "index.html",
    "release.json",
  ]);
});

test("current HTML and marker cannot hide stale or missing JavaScript", async (t) => {
  const { serve, verify } = site(t);
  for (const status of [200, 404]) {
    const fetcher = async (url) => {
      const name = assetName(url);
      return name === "assets/main.js"
        ? new Response("stale", { status })
        : serve(name);
    };
    await assert.rejects(verify(fetcher), /assets\/main.js/);
  }
  await assert.rejects(
    verify(unexpected, "https://other.example/"),
    /destination/,
  );
});

test("new deployment retries a stale CDN within a fixed budget and still rejects permanent drift", async (t) => {
  const { serve, eventually } = site(t);
  let retries = 0;
  const propagating = async (url) =>
    retries === 0
      ? new Response("not propagated", { status: 404 })
      : serve(assetName(url));
  await eventually(propagating, async (delay) => {
    assert.equal(delay, 5000);
    retries++;
  });
  assert.equal(retries, 1);
  retries = 0;
  const drift = async () => new Response("wrong");
  const wait = async () => {
    retries++;
  };
  await assert.rejects(eventually(drift, wait), /differs/);
  assert.equal(retries, 5);
});
