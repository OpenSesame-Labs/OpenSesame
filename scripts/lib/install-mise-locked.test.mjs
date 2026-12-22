import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import * as nodeTest from "node:test";
import { fileURLToPath } from "node:url";
import { readString } from "./json-boundary.mjs";
import { pathCoveredBySparseCheckout } from "./workflow-script-paths.mjs";

const { describe, it } =
  process.env.VITEST === "true" ? await import("vitest") : nodeTest;

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const workflowDir = join(root, ".github/workflows");
const { parse } = createRequire(import.meta.url)("yaml");

const scriptRel = "scripts/lib/install-mise-locked.sh";
const pinsRel = "scripts/lib/mise-pins.sh";
const nodeBootstrap = "bash scripts/lib/install-mise-locked.sh node";
const rustBootstrap = "bash scripts/lib/install-mise-locked.sh rust";
const cachePin = "55cc8345863c7cc4c66a329aec7e433d2d1c52a9";
const legacyKey = "mise-v1-linux-";
const nativeDistributionPath = ".cache/pwa-tailscale-native-http/distributions";
const nativeDistributionKey =
  "pwa-native-distribution-${{ hashFiles('tools/pwa-tailscale-native-http/source.json', 'apps/pages/src/lib/capabilities/tailscale-artifacts.json') }}";
const nativeDistributionSaveIf =
  "github.ref == 'refs/heads/main' && (github.event_name == 'push' || github.event_name == 'schedule' || github.event_name == 'workflow_dispatch') && steps.native_cache.outputs.cache-hit != 'true'";

function read(rel) {
  return readFileSync(join(root, rel), "utf8");
}

function runOf(step) {
  return readString(step?.run) ?? "";
}

function primaryKey(tool) {
  return `mise-v2-\${{ runner.os }}-${tool}-lock-\${{ hashFiles('mise.toml', 'mise.lock') }}`;
}

function seedKey(tool) {
  return `mise-v2-\${{ runner.os }}-seed-main-${tool}-`;
}

function needsNode(step) {
  return /\bnpm\s+(?:ci|run|exec)\b/u.test(runOf(step));
}

function needsRust(step) {
  const uses = readString(step?.uses) ?? "";
  if (uses.startsWith("Swatinem/rust-cache@")) return true;
  return /\b(?:cargo|rustup)\s+/u.test(runOf(step));
}

function sparsePatterns(job) {
  const steps = Array.isArray(job?.steps) ? job.steps : [];
  for (const step of steps) {
    const uses = readString(step?.uses) ?? "";
    if (!uses.startsWith("actions/checkout@")) continue;
    const block = readString(step.with?.["sparse-checkout"]);
    if (block === undefined) return [];
    return block
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.length > 0 && !line.startsWith("#"));
  }
  return [];
}

function assertRestore(step, tool, id) {
  const uses = readString(step?.uses) ?? "";
  assert.equal(uses, `actions/cache/restore@${cachePin}`, id);
  assert.equal(step.with?.path, "~/.local/share/mise", id);
  assert.equal(step.with?.key, primaryKey(tool), id);
  const restoreKeys = readString(step.with?.["restore-keys"]) ?? "";
  assert.ok(restoreKeys.includes(seedKey(tool)), id);
  assert.ok(restoreKeys.includes(legacyKey), id);
  assert.equal(uses.includes("actions/cache/save@"), false, id);
}

function usesOf(step) {
  return readString(step?.uses) ?? "";
}

function isMiseRestore(step, uses) {
  return (
    uses.startsWith("actions/cache/restore@") &&
    step.with?.path === "~/.local/share/mise"
  );
}

/** Workflow text blocks for the pinned native distribution use restore-only cache. */
function nativeDistributionRestoreUses(text) {
  const uses = [];
  for (const block of text.split(/\n {6}- /u)) {
    if (!block.includes(`path: ${nativeDistributionPath}`)) continue;
    const match = block.match(
      /uses:\s+(actions\/cache\/restore@[0-9a-f]{40})/u,
    );
    if (match) uses.push(`uses: ${match[1]}`);
  }
  return uses;
}

/**
 * Installer workflows may not write an Actions cache, except the reviewed
 * native distribution: GHCR restores and saves it, and PWA CD uses the
 * restore-only cache action for the same path and key. install-mise-locked.pwa.test.mjs
 * checks the PWA steps. This file checks the GHCR steps.
 */
function assertInstallerCacheWrites(name, text) {
  if (name === "cd-ghcr-publish.yml") {
    assert.doesNotMatch(text, /uses:\s+actions\/cache@/u, name);
    const saves = text.match(/actions\/cache\/save@[0-9a-f]{40}/gu) ?? [];
    assert.deepEqual(saves, [`actions/cache/save@${cachePin}`], name);
    assert.ok(text.includes(nativeDistributionSaveIf), name);
    assert.ok(text.includes(`path: ${nativeDistributionPath}`), name);
    assert.ok(text.includes(`key: ${nativeDistributionKey}`), name);
    return;
  }
  if (name === "cd-pwa.yml") {
    assert.doesNotMatch(text, /actions\/cache\/save@/u, name);
    assert.doesNotMatch(text, /uses:\s+actions\/cache@[0-9a-f]{40}/u, name);
    const nativeUses = nativeDistributionRestoreUses(text);
    assert.deepEqual(
      nativeUses,
      [
        `uses: actions/cache/restore@${cachePin}`,
        `uses: actions/cache/restore@${cachePin}`,
      ],
      name,
    );
    assert.equal(text.split(nativeDistributionPath).length - 1, 2, name);
    assert.ok(text.includes(`key: ${nativeDistributionKey}`), name);
    return;
  }
  assert.doesNotMatch(text, /actions\/cache\/save@/u, name);
  assert.doesNotMatch(text, /uses:\s+actions\/cache@/u, name);
}

/** GHCR may save only the pinned native distribution, and only after it is built. */
function assertGhcrNativeDistributionCache(jobs) {
  const steps = Array.isArray(jobs["web-pwa-tailscale-wasm"]?.steps)
    ? jobs["web-pwa-tailscale-wasm"].steps
    : [];
  const restores = [];
  const saves = [];
  for (const [id, job] of Object.entries(jobs)) {
    for (const step of job.steps ?? []) {
      if (step.with?.path !== nativeDistributionPath) continue;
      const uses = usesOf(step);
      if (uses.startsWith("actions/cache/restore@"))
        restores.push({ id, step });
      if (uses.startsWith("actions/cache/save@")) saves.push({ id, step });
    }
  }
  assert.deepEqual(
    restores.map(({ id }) => id),
    ["web-pwa-tailscale-wasm"],
  );
  assert.deepEqual(
    saves.map(({ id, step }) => ({ id, name: step.name })),
    [
      {
        id: "web-pwa-tailscale-wasm",
        name: "Save the pinned native PWA distribution",
      },
    ],
  );
  const restore = restores[0].step;
  const save = saves[0].step;
  assert.equal(restore.uses, `actions/cache/restore@${cachePin}`);
  assert.equal(restore.id, "native_cache");
  assert.equal(restore.name, "Restore the pinned native PWA distribution");
  assert.equal(restore.if, undefined);
  assert.equal(save.uses, `actions/cache/save@${cachePin}`);
  assert.equal(save.if, nativeDistributionSaveIf);
  // Best-effort like the trunk ci.yml save steps: trunk CI may reserve the
  // shared key first, and the artifact is already uploaded. Restore stays strict.
  assert.equal(save["continue-on-error"], true);
  assert.equal(restore["continue-on-error"], undefined);
  for (const step of [restore, save]) {
    assert.equal(step.with.key, nativeDistributionKey);
    assert.equal(step.with["restore-keys"], undefined);
  }
  const restoreAt = steps.indexOf(restore);
  const prepareAt = steps.findIndex((step) =>
    runOf(step).includes("loadTailscaleAssets"),
  );
  const uploadAt = steps.findIndex((step) =>
    usesOf(step).startsWith("actions/upload-artifact@"),
  );
  const saveAt = steps.indexOf(save);
  assert.ok(restoreAt >= 0 && restoreAt < prepareAt, "restore before prepare");
  assert.ok(prepareAt < uploadAt && uploadAt < saveAt, "save after upload");
}

// Every workflow that runs the installer, mapped to the test file that checks
// its jobs in detail. A workflow that adopts the installer without an entry
// here fails, so it cannot go uncovered.
const coveredBy = new Map([
  ["cd-ghcr-publish.yml", "install-mise-locked.test.mjs"],
  ["cd-npm-cli.yml", "install-mise-locked.npm-cli.test.mjs"],
  ["cd-pwa.yml", "install-mise-locked.pwa.test.mjs"],
  ["cd-pwa-profile-proof.yml", "install-mise-locked.pwa.test.mjs"],
  ["cd-pwa-stranded-dispatch.yml", "install-mise-locked.pwa.test.mjs"],
]);

function installerWorkflows() {
  return readdirSync(workflowDir).filter((name) =>
    read(join(".github/workflows", name)).includes(
      "bash scripts/lib/install-mise-locked.sh",
    ),
  );
}

/** Where a job's first checkout, its cache restore, bootstrap and first tool steps sit. */
function stepPositions(steps) {
  let checkoutAt = -1;
  let restoreAt = -1;
  let bootAt = -1;
  let nodeAt = -1;
  let rustAt = -1;
  steps.forEach((step, index) => {
    const uses = readString(step?.uses) ?? "";
    const run = runOf(step).trim();
    if (uses.startsWith("actions/checkout@") && checkoutAt < 0) {
      checkoutAt = index;
    }
    if (isMiseRestore(step, uses)) restoreAt = index;
    if (run === nodeBootstrap || run === rustBootstrap) bootAt = index;
    if (nodeAt < 0 && run !== nodeBootstrap && needsNode(step)) {
      nodeAt = index;
    }
    if (rustAt < 0 && run !== rustBootstrap && needsRust(step)) {
      rustAt = index;
    }
  });
  return { checkoutAt, restoreAt, bootAt, nodeAt, rustAt };
}

/** A sparse checkout must still carry the installer, its pins and the mise files. */
function assertSparseCheckoutCoversInstaller(job, label) {
  const patterns = sparsePatterns(job);
  assert.equal(pathCoveredBySparseCheckout(scriptRel, patterns), true, label);
  assert.equal(pathCoveredBySparseCheckout(pinsRel, patterns), true, label);
  if (patterns.length > 0) {
    assert.ok(patterns.includes("/mise.toml"), label);
    assert.ok(patterns.includes("/mise.lock"), label);
  }
}

/** Restoring the cache needs actions: read; the Rust build job holds actions: write. */
function assertActionsPermission({ doc, id, job, label }) {
  if (job.permissions === undefined) {
    assert.equal(doc.permissions?.actions, "read", label);
  } else if (id === "opensesame-amd64-rust") {
    assert.equal(job.permissions.actions, "write", label);
    assert.equal(job.permissions.contents, "read", label);
  } else {
    assert.equal(job.permissions.actions, "read", label);
  }
}

/** One job: no tools means no bootstrap; otherwise checkout, restore, bootstrap, tools. */
function assertJobBootstrapsLockedMise({ doc, name, id, job }) {
  const steps = Array.isArray(job?.steps) ? job.steps : [];
  const label = `${name}:${id}`;
  const { checkoutAt, restoreAt, bootAt, nodeAt, rustAt } =
    stepPositions(steps);
  const tool = nodeAt >= 0 ? "node" : rustAt >= 0 ? "rust" : "";
  assert.equal(nodeAt >= 0 && rustAt >= 0, false, label);
  if (tool === "") {
    assert.equal(restoreAt, -1, `${label} restores without tools`);
    assert.equal(bootAt, -1, `${label} bootstraps without tools`);
    return;
  }
  assert.ok(checkoutAt >= 0, label);
  assert.ok(restoreAt > checkoutAt, `${label} restores after checkout`);
  assert.ok(bootAt > restoreAt, `${label} bootstraps after restore`);
  const needAt = tool === "node" ? nodeAt : rustAt;
  assert.ok(needAt > bootAt, `${label} runs tools before locked mise`);
  assert.equal(
    runOf(steps[bootAt]).trim(),
    tool === "node" ? nodeBootstrap : rustBootstrap,
    label,
  );
  assertRestore(steps[restoreAt], tool, label);
  assert.equal(steps[restoreAt].if, undefined, label);
  assert.equal(steps[bootAt].if, undefined, label);
  assertSparseCheckoutCoversInstaller(job, label);
  assertActionsPermission({ doc, id, job, label });
}

describe("locked mise bootstrap", () => {
  it("every workflow that runs the installer has a coverage test", () => {
    const present = installerWorkflows();
    assert.ok(present.length > 0);
    for (const name of present) {
      assert.ok(coveredBy.has(name), `${name} has no coverage test`);
      const text = read(join(".github/workflows", name));
      assert.doesNotMatch(text, /jdx\/mise-action/u, name);
      assert.doesNotMatch(text, /^[ \t]+cache:[ \t]+true[ \t]*$/mu, name);
      assertInstallerCacheWrites(name, text);
    }
    for (const [name, file] of coveredBy) {
      assert.ok(present.includes(name), `${name} no longer runs the installer`);
      assert.ok(
        read(join("scripts/lib", file)).includes(name),
        `${file}: ${name}`,
      );
    }
  });

  it("covers GHCR CD toolchain jobs and saves only the pinned native distribution", () => {
    const ci = read(".github/workflows/ci.yml");
    assert.ok(ci.includes(`key: ${primaryKey("node")}`));
    assert.ok(ci.includes(`key: ${primaryKey("rust")}`));
    assert.ok(ci.includes(seedKey("node")));
    assert.ok(ci.includes(seedKey("rust")));
    assert.ok(ci.includes(legacyKey));
    const required = ["cd-ghcr-publish.yml"];
    const present = installerWorkflows();
    for (const name of required) assert.ok(present.includes(name), name);
    // Only this test's workflows: PWA CD has its own coverage test and its own
    // invocation (install-mise-locked.pwa.test.mjs).
    for (const name of required) {
      const text = read(join(".github/workflows", name));
      assert.doesNotMatch(text, /jdx\/mise-action/u, name);
      assert.doesNotMatch(text, /uses:\s+actions\/cache@/u, name);
      assert.doesNotMatch(text, /^[ \t]+cache:[ \t]+true[ \t]*$/mu, name);
      const doc = parse(text);
      const jobs = doc.jobs ?? {};
      const ids = Object.keys(jobs);
      assert.ok(ids.length > 0, name);
      for (const id of ids) {
        assertJobBootstrapsLockedMise({ doc, name, id, job: jobs[id] });
      }
      assertGhcrNativeDistributionCache(jobs);
    }
  });
});
