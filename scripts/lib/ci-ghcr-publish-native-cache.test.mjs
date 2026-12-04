import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as nodeTest from "node:test";
import { repoRootFromHere } from "./ci-changed-areas.mjs";

const { describe, it } =
  process.env.VITEST === "true" ? await import("vitest") : nodeTest;

const root = repoRootFromHere();
const workflow = readFileSync(
  join(root, ".github/workflows/cd-ghcr-publish.yml"),
  "utf8",
);
const ci = readFileSync(join(root, ".github/workflows/ci.yml"), "utf8");

const cachePath = "path: .cache/pwa-tailscale-native-http/distributions";
const cacheKey =
  "key: pwa-native-distribution-${{ hashFiles('tools/pwa-tailscale-native-http/source.json', 'apps/pages/src/lib/capabilities/tailscale-artifacts.json') }}";

/** loadTailscaleAssets re-verifies every pinned digest after a cache restore. */
function assertTailscaleDigests() {
  const tailscaleLoader = readFileSync(
    join(root, "apps/pages/scripts/tailscale-wasm-assets.mjs"),
    "utf8",
  );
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
    const native = workflow.slice(
      workflow.indexOf("  web-pwa-tailscale-wasm:"),
      workflow.indexOf("  opensesame-amd64-rust:"),
    );
    assert.ok(ci.includes(cachePath) && ci.includes(cacheKey));
    assertNativeDistributionSteps(native);
    assertTailscaleDigests();
  });
});
