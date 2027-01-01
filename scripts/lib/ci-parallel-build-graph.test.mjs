import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as nodeTest from "node:test";
import { repoRootFromHere } from "./ci-changed-areas.mjs";

// quality:test loads this file with Vitest. The graph contract also runs under node --test.
const { describe, it } =
  process.env.VITEST === "true" ? await import("vitest") : nodeTest;

const read = (name) =>
  readFileSync(join(repoRootFromHere(), ".github/workflows", name), "utf8");
const ci = read("ci.yml");
const prerelease = read("ci-prerelease-checks.yml");
const candidates = [read("full-suite.yml"), prerelease];

function jobs(text) {
  return Object.fromEntries(
    [
      ...text
        .split("\njobs:\n")[1]
        .matchAll(
          /^ {2}([a-z][a-z0-9-]*):\n([\s\S]*?)(?=^ {2}[a-z][a-z0-9-]*:\n|(?![\s\S]))/gm,
        ),
    ].map((match) => [match[1], match[2]]),
  );
}

function needsLine(job) {
  return /\n {4}needs: (.+)\n/.exec(job)?.[1] ?? "";
}

const current = jobs(ci);
const rust = current["rust-build"];
function contains(text, ...parts) {
  for (const part of parts) assert.ok(text.includes(part), part);
}

describe("typescript and rust graphs share one parallel edge", () => {
  it("starts both builds from changes and from nothing else", () => {
    for (const id of ["typescript-build", "rust-build"]) {
      assert.equal(needsLine(current[id]), "[changes]");
      assert.doesNotMatch(current[id], /\n {4}concurrency:/);
    }
    const gate = current["workflow-inventory-gate"];
    assert.equal(needsLine(gate), "[]");
    assert.ok(!gate.includes("needs.changes.outputs.typescript"));
  });

  it("sizes hosted builds after cache restore and leaves self-hosted builds capped", () => {
    const setup = rust.indexOf("Set Cargo parallelism");
    const restore = rust.indexOf("uses: Swatinem/rust-cache@");
    const build = rust.indexOf("ci-affected-builds.mjs run-cargo");
    assert.ok(restore >= 0 && restore < setup && setup < build);
    assert.ok(build < rust.indexOf("--features bitwarden-compat"));
    assert.match(rust.slice(0, restore), /CARGO_BUILD_JOBS: 2/);
    const step = rust.slice(setup, build).split("\n      - ")[0];
    assert.ok(step.includes("if: runner.environment == 'github-hosted'"));
    assert.ok(step.includes('jobs="$(nproc)"'));
    assert.ok(step.includes('echo "CARGO_BUILD_JOBS=$jobs" >> "$GITHUB_ENV"'));
  });

  it("keeps the required reporter names and their always() edges", () => {
    for (const [id, name, build] of [
      ["typescript", "TypeScript", "typescript-build"],
      ["bundle-check", "Bundle budgets", "typescript-build"],
      ["rust-check", "Rust", "rust-build"],
    ]) {
      contains(current[id], `name: ${name}\n`);
      assert.equal(needsLine(current[id]), `[changes, ${build}]`);
    }
    assert.equal(ci.match(/ {4}if: always\(\)/g)?.length, 3);
    contains(
      rust,
      "fail-fast: false",
      "shard: ${{ fromJSON(needs.changes.outputs.rust_shards) }}",
      "CARGO_SHARD: ${{ matrix.shard }}",
      "CARGO_SHARD_COUNT: 4",
      "matrix.shard == 0 && steps.affected.outputs.bitwarden == 'true'",
      "runs-on: ${{ fromJSON(needs.changes.outputs.linux_runner) }}",
      "Tyler has not approved them.",
    );
    assert.doesNotMatch(rust, /^ {4}runs-on: ubuntu-latest-[0-9]+-cores/m);
  });
});

describe("delivery authorization qualification", () => {
  function browserTests(pkg) {
    for (const workflow of candidates)
      contains(
        workflow,
        `npm run test:e2e -w @opensesame/${pkg}`,
        "AGENT_BROWSER_CHROME: /usr/bin/google-chrome",
      );
    assert.ok(!ci.includes(`${pkg} test:e2e`));
  }

  it("qualifies CUA browser tests in dev and prerelease instead of trunk", () => {
    browserTests("cua-password-reset");
  });
  it("qualifies sandbox browser tests in candidate delivery workflows", () => {
    browserTests("agent-sandboxes");
    contains(
      prerelease,
      "contains(steps.affected.outputs.packages, '@opensesame/agent-sandboxes')",
    );
  });
  it("starts agent-browser with the real node, not a shim that needs more environment", () => {
    // The driver hands the browser only HOME and PATH (packages/cua-password-reset).
    const setup = [
      'PATH="$(dirname "$(node -p process.execPath)"):$PATH"',
      'AGENT_BROWSER="$(cd packages/cua-password-reset && realpath "$(npm exec -- which agent-browser)")"',
    ].join("\n          ");
    for (const workflow of candidates) {
      assert.equal(workflow.split("AGENT_BROWSER=").length, 3);
      assert.equal(workflow.split(setup).length, 3);
    }
  });
  it("pins sync authorization to the candidate without cancelling another delivery", () => {
    const workflow = read("sync-target-security.yml");
    contains(
      workflow,
      "workflow_call:",
      "ref: ${{ needs.admit.outputs.revision || github.sha }}",
      "persist-credentials: false",
      "inputs.source_sha && github.run_id",
      "cancel-in-progress: ${{ !inputs.source_sha }}",
    );
    assert.match(workflow, /source_sha:\n(?:.*\n)*? {8}required: true/);
    assert.ok(!workflow.includes("continue-on-error"));
    assert.doesNotMatch(workflow, /^ {2}(?:push|pull_request|merge_group):/m);
  });
  it("requires sync authorization before prerelease qualification can succeed", () => {
    const delivery = jobs(prerelease);
    contains(
      delivery["sync-target-security"],
      "needs: admission",
      "uses: ./.github/workflows/sync-target-security.yml",
      "source_sha: ${{ inputs.source_sha }}",
    );
    assert.match(delivery.gate, /needs: \[[^\n]*\bsync-target-security\b/);
    contains(delivery.gate, "toJSON(needs)");
  });
});
