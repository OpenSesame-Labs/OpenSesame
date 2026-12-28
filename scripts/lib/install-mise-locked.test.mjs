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
 * restore-only cache action for the same path and key.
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

function installerWorkflows() {
  return readdirSync(workflowDir).filter((name) =>
    read(join(".github/workflows", name)).includes(
      "bash scripts/lib/install-mise-locked.sh",
    ),
  );
}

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

const node24 = "bash scripts/lib/install-mise-locked.sh node@24";
const hurlBootstrap =
  "bash scripts/lib/install-mise-locked.sh node@24 hurl@8.1.0";
const runnerNode = "node scripts/release/cd-resolve-main-ci-run.mjs";

const ghcr = "cd-ghcr-publish.yml";
const npmCli = "cd-npm-cli.yml";
const pwa = "cd-pwa.yml";
const pages = [pwa, "cd-pwa-profile-proof.yml", "cd-pwa-stranded-dispatch.yml"];

function expectedBootstrap(name, id, tool) {
  if (name === ghcr) return tool === "rust" ? rustBootstrap : nodeBootstrap;
  return name === pwa && id === "preview_smoke" ? hurlBootstrap : node24;
}

function detectTools(name, step, bootstraps) {
  const uses = usesOf(step);
  const run = runOf(step);
  if (name === ghcr) {
    const tools = [];
    if (/\bnpm\s+(?:ci|run|exec)\b/u.test(run)) tools.push("node");
    if (
      uses.startsWith("Swatinem/rust-cache@") ||
      /\b(?:cargo|rustup)\s+/u.test(run)
    )
      tools.push("rust");
    return tools;
  }
  if (uses.includes("publish-npm-package")) return ["node"];
  const command =
    name === npmCli ? /\b(?:node|npm)\s+\S/u : /\b(?:node|npm|hurl)\s+\S/u;
  return !bootstraps.includes(run.trim()) && command.test(run) ? ["node"] : [];
}

function checkToolOrder({ name, id, label, steps, boot, bootstraps }) {
  const tools = new Set();
  if (name === pwa && id === "proof")
    assert.ok(
      steps.some((step) => runOf(step).trim() === runnerNode),
      label,
    );
  for (const [index, step] of steps.entries()) {
    if (name === npmCli && usesOf(step).startsWith("actions/cache/restore@"))
      assertRestore(step, "node", label);
    const required = detectTools(name, step, bootstraps);
    if (!required.length) continue;
    for (const tool of required) tools.add(tool);
    // Only the proof resolver runs on the runner's own Node before mise.
    if (name === pwa && id === "proof" && runOf(step).trim() === runnerNode) {
      assert.ok(index < boot, label);
      assert.equal(step.if, undefined, label);
    } else assert.ok(index > boot, `${label} runs tools before locked mise`);
  }
  return tools;
}

function checkJobSetup({ doc, name, id, job, label, steps, restore, boot }) {
  const isGhcr = name === ghcr;
  const patterns = sparsePatterns(job);
  for (const file of [scriptRel, pinsRel])
    assert.equal(pathCoveredBySparseCheckout(file, patterns), true, label);
  if (name === npmCli) return;
  for (const index of [restore, boot])
    assert.equal(steps[index].if, undefined, label);
  if (patterns.length) {
    assert.ok(patterns.includes("/mise.toml"), label);
    assert.ok(
      patterns.includes("/mise.lock") ||
        (!isGhcr && patterns.includes("mise.lock")),
      label,
    );
  }
  if (isGhcr) assertActionsPermission({ doc, id, job, label });
  else {
    const granted = (
      job.permissions === undefined ? doc.permissions : job.permissions
    )?.actions;
    assert.ok(granted === "read" || granted === "write", label);
  }
}
function assertJob(doc, name, id, job) {
  const steps = Array.isArray(job?.steps) ? job.steps : [];
  const label = `${name}:${id}`;
  if (name === npmCli && id === "production") {
    // This job only reports the publication policy.
    assert.deepEqual(job.permissions, {});
    assert.equal(steps.length, 1);
    assert.match(runOf(steps[0]), /npm publication is disabled/);
    assert.doesNotMatch(runOf(steps[0]), /secrets\.|inputs\.|npm publish/);
    return;
  }
  const isGhcr = name === ghcr;
  const isCli = name === npmCli;
  const bootstraps = isGhcr
    ? [nodeBootstrap, rustBootstrap]
    : isCli
      ? [node24]
      : [node24, hurlBootstrap];
  const checkout = steps.findIndex((step) =>
    usesOf(step).startsWith("actions/checkout@"),
  );
  const restore = steps.findLastIndex((step) =>
    isMiseRestore(step, usesOf(step)),
  );
  const boot = steps.findLastIndex((step) =>
    bootstraps.includes(runOf(step).trim()),
  );

  const tools = checkToolOrder({ name, id, label, steps, boot, bootstraps });
  if (!tools.size && !isCli) {
    assert.equal(restore, -1, label);
    assert.equal(boot, -1, label);
    return;
  }
  assert.equal(tools.size, 1, label);
  const tool = tools.has("rust") ? "rust" : "node";
  assert.ok(checkout >= 0 && restore > checkout && boot > restore, label);
  const expected = expectedBootstrap(name, id, tool);
  assert.equal(runOf(steps[boot]).trim(), expected, label);
  assertRestore(steps[restore], tool, label);

  checkJobSetup({ doc, name, id, job, label, steps, restore, boot });
}
function checkWorkflow(name) {
  const text = read(join(".github/workflows", name));
  assert.doesNotMatch(text, /jdx\/mise-action/u, name);
  assert.doesNotMatch(text, /uses:\s+actions\/cache@/u, name);
  assert.doesNotMatch(text, /^[ \t]+cache:[ \t]+true[ \t]*$/mu, name);
  assertInstallerCacheWrites(name, text);
  const doc = parse(text);
  const jobs = doc.jobs ?? {};
  assert.ok(Object.keys(jobs).length > 0, name);
  for (const [id, job] of Object.entries(jobs)) assertJob(doc, name, id, job);
  if (name === ghcr) assertGhcrNativeDistributionCache(jobs);
  if (name === pwa || name === npmCli) {
    assert.equal(jobs.promotion_failed?.permissions?.actions, "read");
    assert.equal(jobs.promotion_failed?.permissions?.contents, "write");
  }
  if (name === pwa) assert.equal(jobs.deploy?.permissions?.actions, undefined);
}
const cases = [
  [
    "covers GHCR CD toolchain jobs and saves only the pinned native distribution",
    [ghcr],
  ],
  ["covers PWA CD jobs and does not save the cache", pages],
  ["covers every cd-npm-cli job and does not save the cache", [npmCli]],
];
describe("locked mise bootstrap", () => {
  it("every workflow that runs the installer has a coverage test", () => {
    const ci = read(".github/workflows/ci.yml");
    for (const tool of ["node", "rust"]) {
      assert.ok(ci.includes(`key: ${primaryKey(tool)}`));
      assert.ok(ci.includes(seedKey(tool)));
    }
    assert.ok(ci.includes(legacyKey));
    assert.deepEqual(
      installerWorkflows().sort(),
      cases.flatMap(([, names]) => names).sort(),
    );
  });
  for (const [title, names] of cases)
    it(title, () => names.forEach(checkWorkflow));
});
