/** A real repository containing the reviewed policy, its sources, and the executing checker. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { coverageViolations, sha256 } from "../lib/exposure-coverage.mjs";
import {
  POLICY_PATH,
  encodeSourceDigest,
  exposureViolations,
  parsePolicy,
  validatePolicy,
} from "../lib/exposure-policy.mjs";
import { CHECKER_SOURCES } from "./exposure-matrix-gate.mjs";

const source = fileURLToPath(new URL("../../", import.meta.url));
export const GATE = "scripts/security/exposure-matrix-gate.mjs";
export const POLICY = POLICY_PATH;
export const CLAIM = "packages/control-plane/src/routes/claim-presentation.ts";

function reviewedFiles(root, baseline) {
  const originals = new Map();
  const modes = new Map();
  const path = (name) => join(root, name);
  const write = (name, bytes) => {
    mkdirSync(dirname(path(name)), { recursive: true });
    writeFileSync(path(name), bytes);
  };
  for (const name of new Set([
    ...CHECKER_SOURCES,
    ...Object.keys(baseline.sources),
    POLICY,
    ".githooks/pre-push",
  ])) {
    const bytes = readFileSync(join(source, name));
    const mode = statSync(join(source, name)).mode & 0o777;
    originals.set(name, bytes);
    modes.set(name, mode);
    write(name, bytes);
    chmodSync(path(name), mode);
  }
  const read = (name) => readFileSync(path(name), "utf8");
  const replace = (name, before, after) => {
    const current = read(name);
    assert.ok(current.includes(before), `mutation anchor moved: ${name}`);
    write(name, current.replace(before, after));
  };
  const restore = (name) => {
    assert.ok(originals.has(name), `unreviewed fixture source: ${name}`);
    rmSync(path(name), { recursive: true, force: true });
    write(name, originals.get(name));
    chmodSync(path(name), modes.get(name));
  };
  return { path, write, read, replace, restore };
}

function gitTools(root, environment) {
  const command = (args, options = {}) =>
    spawnSync("git", args, {
      cwd: root,
      encoding: "utf8",
      timeout: 30_000,
      maxBuffer: 8 * 1024 * 1024,
      ...options,
      env: { ...environment, ...options.env },
    });
  const git = (args, input) => {
    const result = command(args, { input });
    assert.equal(result.status, 0, result.stderr || result.error?.message);
    return result.stdout.trimEnd();
  };
  const commit = (message = "fixture revision") => {
    git(["add", "--all"]);
    git([
      "-c",
      "core.hooksPath=/dev/null",
      "-c",
      "commit.gpgsign=false",
      "-c",
      "user.name=Exposure Fixture",
      "-c",
      "user.email=exposure@example.test",
      "commit",
      "-qm",
      message,
    ]);
    return git(["rev-parse", "HEAD"]);
  };
  return { command, git, commit };
}

export function gateFixture(t) {
  const container = mkdtempSync(join(tmpdir(), "exposure-gate-"));
  const root = join(container, "repository");
  mkdirSync(root);
  t.after(() => rmSync(container, { recursive: true, force: true }));
  const baseline = JSON.parse(readFileSync(join(source, POLICY), "utf8"));
  const files = reviewedFiles(root, baseline);
  const environment = {
    ...process.env,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_SYSTEM: "/dev/null",
    NODE_OPTIONS: "",
  };
  const { command, git, commit } = gitTools(root, environment);
  git(["init", "-q", "--initial-branch=main"]);
  const head = commit("reviewed exposure baseline");
  const run = (args = [], options = {}) =>
    spawnSync(process.execPath, [files.path(GATE), ...args], {
      cwd: root,
      encoding: "utf8",
      timeout: 30_000,
      maxBuffer: 8 * 1024 * 1024,
      ...options,
      env: { ...environment, ...options.env },
    });
  return {
    root,
    container,
    head,
    ...files,
    git,
    command,
    commit,
    run,
    baseline,
  };
}

// The real pre-push hook also invokes the mandatory formal gate. Install its
// actual selector and policy so this fixture exercises both gate entry points.
export function installFormalGate(f) {
  for (const name of [
    "scripts/lib/json-boundary.mjs",
    "scripts/quality/pr-scope-gate.mjs",
    "scripts/security/cargo-lock-projection.py",
    "scripts/security/cargo-workspace-projection.py",
    "scripts/security/cargo-workspace-multipackage.py",
    "scripts/security/formal-proof-lock-history.mjs",
    "scripts/security/formal-proof-host-cli.mjs",
    "scripts/security/formal-proof-manifest-set.mjs",
    "scripts/security/formal-proof-pinned-suites.mjs",
    "scripts/security/formal-proof-source-selection.mjs",
    "scripts/security/formal-proof-spiffe-peer-domain.mjs",
    "scripts/security/formal-proof-source-history.mjs",
    "scripts/security/formal-proof-push-gate.mjs",
    "scripts/security/formal-proof-push-gate-registry.mjs",
    "scripts/security/formal-proof-push-history.mjs",
    "scripts/security/formal-proof-lock-history.mjs",
    "scripts/security/formal-proof-remote-main.mjs",
    "scripts/security/formal-proof-required-suites.mjs",
    "scripts/security/formal-proof-runner-history.mjs",
    "scripts/security/formal-proof-runner-pins.mjs",
    "scripts/security/formal-proof-runner-pins.json",
    "spec/formal/proof-registry.json",
    "spec/formal/proof-requirements.json",
  ])
    f.write(name, readFileSync(join(source, name)));
  f.head = f.commit("install mandatory formal push gate");
}

export function assertClean(result) {
  assert.equal(result.status, 0, result.stderr || result.error?.message);
  assert.match(result.stdout, /exposure matrix: CLEAN/);
}

export function assertBlocked(result, rule) {
  assert.notEqual(result.status, 0, result.stdout);
  assert.match(`${result.stdout}\n${result.stderr}`, rule);
  assert.doesNotMatch(result.stdout, /exposure matrix: CLEAN/);
}

export function assertSourceDrift(t, paths, rule = /EM-DRIFT/u) {
  const f = gateFixture(t);
  assertClean(f.run());
  for (const path of paths) {
    f.write(path, `${f.read(path)}\n// deliberate unreviewed drift\n`);
    assertBlocked(f.run(), rule);
    f.restore(path);
  }
}
export function assertRefChecks(f, head, rule, branch = "main") {
  assertBlocked(f.run(["--ref", head]), rule);
  const ref = `refs/heads/${branch}`;
  assertBlocked(
    f.run(["--push-refs"], {
      input: `${ref} ${head} ${ref} ${"0".repeat(40)}\n`,
    }),
    rule,
  );
}
export function assertCheckerDrift(t, path) {
  const f = gateFixture(t);
  assert.ok(CHECKER_SOURCES.includes(path));
  f.write(path, `${f.read(path)}\n// unstaged checker drift\n`);
  const rule = /EM-CHECKER-SNAPSHOT/u;
  assertBlocked(f.run(["--staged"]), rule);
  assertRefChecks(f, f.head, rule);
}

const baseline = parsePolicy(
  readFileSync(new URL(`../../${POLICY}`, import.meta.url)),
);
export const matrix = () => structuredClone(baseline);
export const rules = (value) =>
  exposureViolations(validatePolicy(value)).map((issue) => issue.rule);

export const snapshot = (...paths) => ({
  paths: () => paths,
  mode: () => "100644",
  read: () => Buffer.alloc(0),
});
export const surface = (value, id) =>
  value.surfaces.find((item) => item.id === id);
export function assertBindings(id, contract, other) {
  for (const role of ["implementation", "regressions"]) {
    for (const path of contract[role]) {
      const value = matrix();
      const row = surface(value, id);
      row[role] = row[role].filter((item) => item !== path);
      const target = surface(value, other)[role];
      if (!target.includes(path)) target.push(path);
      const expected = `EM-BINDING: ${id} is missing its ${role} binding ${path}`;
      assert.ok(
        coverageViolations(value, snapshot()).includes(expected),
        expected,
      );
    }
  }
}
export function assertUnclassifiedHelper(t, path, bytes) {
  const f = gateFixture(t);
  const rule = /EM-COVERAGE: unclassified protected source/u;
  f.write(path, bytes);
  assertBlocked(f.run(), rule);
  f.git(["add", path]);
  assertBlocked(f.run(["--staged"]), rule);
  const value = matrix();
  value.sources[path] = encodeSourceDigest(sha256(Buffer.from(f.read(path))));
  assert.throws(() => validatePolicy(value), /unbound or invalid source/u);
  return { f, value, rule };
}
