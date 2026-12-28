import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as nodeTest from "node:test";
import { imageLeaf, probePlan } from "../ci/oci-image-smoke.mjs";
import { repoRootFromHere } from "./ci-changed-areas.mjs";
import { checkouts, readWorkflow } from "./ci-checkout.test-support.mjs";

const { test, describe, it } =
  process.env.VITEST === "true" ? await import("vitest") : nodeTest;

const root = repoRootFromHere();
const { yaml: text, workflow } = readWorkflow("cd-ghcr-publish");
const read = (path) => readFileSync(join(root, path), "utf8");
function runNode(args, options = {}) {
  return spawnSync(process.execPath, args, {
    cwd: root,
    encoding: "utf8",
    ...options,
  });
}

function checkLocalTags(step, image) {
  const temp = mkdtempSync(join(tmpdir(), "ghcr-proof-tags-"));
  try {
    const output = join(temp, "output");
    const result = spawnSync("bash", ["-c", step.run], {
      env: { PATH: process.env.PATH, IMAGE_NAME: image, GITHUB_OUTPUT: output },
      encoding: "utf8",
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(
      readFileSync(output, "utf8"),
      `version=0.0.0-local\nlist=${image}:local\n`,
    );
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}
function checkImageJob(id, image) {
  const job = workflow.jobs[id];
  assert.equal(job.environment, undefined, id);
  assert.equal(job.permissions.packages, undefined, id);
  assert.equal(job.permissions["id-token"], undefined, id);
  assert.equal(job.permissions.attestations, undefined, id);
  const build = job.steps.find((step) => step.name === "Build");
  const smoke = job.steps.find((step) => step.name === "Smoke image");
  const tags = job.steps.find((step) => step.name === "Image tags");
  assert.equal(build.with.push, false);
  assert.equal(build.with.load, true);
  assert.equal(build.with.provenance, false);
  assert.equal(smoke.if, "steps.dockerfile.outputs.present == 'true'");
  assert.equal(tags.if, smoke.if);
  checkLocalTags(tags, image);
}

test("all refs are local proof builds with no publication authority", () => {
  assert.deepEqual(workflow.on.push.branches, ["main"]);
  assert.equal(workflow.on.push.tags, undefined);
  assert.ok(Object.hasOwn(workflow.on, "workflow_dispatch"));
  assert.doesNotMatch(
    text,
    /GHCR_PUBLISH_TOKEN|secrets\.GITHUB_TOKEN|docker\/login-action|docker push|imagetools create/,
  );
  const notice = workflow.jobs["publication-disabled"];
  assert.deepEqual(notice.permissions, {});
  assert.match(notice.steps[0].run, /qualified OCI candidates/);
  assert.equal(workflow.jobs.manifests, undefined);
});

for (const [id, image] of [
  ["images", "cli"],
  ["opensesame-amd64", "opensesame"],
  ["web-pwa-amd64", "web-pwa"],
]) {
  test(`checks local build and smoke tests for ${id} without pushing`, () =>
    checkImageJob(id, image));
}

describe("oci image smoke", () => {
  it("classifies version and http probes", () => {
    assert.equal(imageLeaf("ghcr.io/opensesame-labs/cli:next"), "cli");
    assert.deepEqual(probePlan("ghcr.io/opensesame-labs/opensesame:sha-abc"), {
      kind: "version",
    });
    assert.equal(probePlan("web-pwa:local").port, 5180);
    assert.equal(probePlan("control-plane:local").loopback, true);
    assert.equal(probePlan("control-plane:local").path, "/v1/health/live");
  });

  it("requires Docker for named images", () => {
    const script = join(root, "scripts/ci/oci-image-smoke.mjs");
    const ran = runNode([script]);
    assert.equal(ran.status, 0, ran.stderr);
    assert.match(ran.stdout, /oci-image-smoke: no image arguments, skip/);
    const missing = runNode([script, "control-plane:local"], {
      env: { PATH: "" },
    });
    assert.equal(missing.status, 1);
    assert.match(missing.stderr, /docker unavailable/);
  });
});

describe("GHCR Pages sparse checkout and Biome", () => {
  it("loads capability-graph.mjs with plain node without packages/", () => {
    const loaded = runNode([
      "--input-type=module",
      "-e",
      'import "./apps/pages/scripts/lib/capability-graph.mjs"',
    ]);
    assert.equal(loaded.status, 0, loaded.stderr);
  });

  it("checks out .gitignore with biome.json for the Pages build", () => {
    const [checkout] = checkouts(workflow.jobs["web-pwa-amd64"]);
    const paths = String(checkout.with["sparse-checkout"])
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
    assert.ok(paths.includes("/.gitignore"));
    assert.ok(paths.includes("/biome.json"));
  });

  it("biome format needs a root .gitignore when biome.json is present", () => {
    const fixture = mkdtempSync(join(tmpdir(), "ghcr-biome-ignore-"));
    const biome = createRequire(join(root, "package.json")).resolve(
      "@biomejs/biome/bin/biome",
    );
    const format = () =>
      runNode(
        [biome, "format", "--stdin-file-path", join(fixture, "file.ts")],
        {
          cwd: fixture,
          input: "export const n=1\n",
        },
      );
    try {
      copyFileSync(join(root, "biome.json"), join(fixture, "biome.json"));
      const missing = format();
      assert.notEqual(missing.status, 0);
      assert.match(missing.stderr, /couldn't find an ignore file/);
      copyFileSync(join(root, ".gitignore"), join(fixture, ".gitignore"));
      const present = format();
      assert.equal(present.status, 0, present.stderr);
    } finally {
      rmSync(fixture, { recursive: true, force: true });
    }
  });
});

const cachePath = "path: .cache/pwa-tailscale-native-http/distributions";
const cacheKey =
  "key: pwa-native-distribution-${{ hashFiles('tools/pwa-tailscale-native-http/source.json', 'apps/pages/src/lib/capabilities/tailscale-artifacts.json') }}";

/** loadTailscaleAssets re-verifies every pinned digest after a cache restore. */
function assertTailscaleDigests() {
  const tailscaleLoader = read("apps/pages/scripts/tailscale-wasm-assets.mjs");
  assert.match(
    tailscaleLoader,
    /export async function loadTailscaleAssets\(\)[\s\S]*assertTailscaleHash/,
  );
  const loadBody = tailscaleLoader.slice(
    tailscaleLoader.indexOf("export async function loadTailscaleAssets"),
    tailscaleLoader.indexOf("export function tailscaleWasmAssets"),
  );
  assert.equal((loadBody.match(/assertTailscaleHash/g) ?? []).length, 4);
}

/**
 * The restore stays read-only and ahead of the prepare step; save is main-only
 * and best-effort, like the trunk ci.yml save steps that share this key.
 */
function assertNativeDistributionSteps(native) {
  assert.ok(native.includes(cachePath) && native.includes(cacheKey));
  const cacheAt = native.indexOf(
    "name: Restore the pinned native PWA distribution",
  );
  const verifyAt = native.indexOf(
    "name: Prepare pinned Tailscale native distributions",
  );
  assert.ok(cacheAt >= 0 && cacheAt < verifyAt);
  const restore = native.slice(cacheAt, verifyAt);
  assert.ok(restore.includes(cachePath) && restore.includes(cacheKey));
  assert.doesNotMatch(restore, /restore-keys:/);
  assert.match(
    restore,
    /uses: actions\/cache\/restore@55cc8345863c7cc4c66a329aec7e433d2d1c52a9/,
  );
  const saveAt = native.indexOf(
    "name: Save the pinned native PWA distribution",
  );
  const uploadAt = native.indexOf("uses: actions/upload-artifact@");
  assert.ok(verifyAt < uploadAt && uploadAt < saveAt);
  const save = native.slice(saveAt);
  assert.ok(
    save.includes(
      "if: github.ref == 'refs/heads/main' && (github.event_name == 'push' || github.event_name == 'schedule' || github.event_name == 'workflow_dispatch') && steps.native_cache.outputs.cache-hit != 'true'",
    ),
  );
  assert.ok(save.includes(cachePath) && save.includes(cacheKey));
  // Never from a failed build. A reserve-cache race with trunk CI, or a
  // transient save error, must not fail the proof once the artifact is
  // uploaded; nothing before the save may swallow a failure.
  assert.doesNotMatch(save, /always\(\)|failure\(\)/);
  assert.ok(
    save.includes(
      "continue-on-error: true\n        uses: actions/cache/save@55cc8345863c7cc4c66a329aec7e433d2d1c52a9",
    ),
  );
  assert.doesNotMatch(native.slice(0, saveAt), /continue-on-error/);
}

describe("GHCR native distribution cache", () => {
  it("restores the pinned native PWA distribution read-only and saves it best-effort on main", () => {
    const native = text.slice(
      text.indexOf("  web-pwa-tailscale-wasm:"),
      text.indexOf("  opensesame-amd64-rust:"),
    );
    const ci = read(".github/workflows/ci.yml");
    assert.ok(ci.includes(cachePath) && ci.includes(cacheKey));
    assertNativeDistributionSteps(native);
    assertTailscaleDigests();
  });
});
