import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as nodeTest from "node:test";
import { repoRootFromHere } from "./ci-changed-areas.mjs";

// quality:test loads this file with Vitest. The CD contract also runs under node --test.
const { describe, it } =
  process.env.VITEST === "true" ? await import("vitest") : nodeTest;

const root = repoRootFromHere();
const trusted =
  "TRUSTED_CACHE_SAVE: ${{ github.event_name == 'merge_group' || (github.event_name == 'push' && github.ref == 'refs/heads/main') || (github.event_name == 'workflow_dispatch' && github.ref == 'refs/heads/main') }}";
const mainSeed =
  "MAIN_CACHE_SEED: ${{ (github.event_name == 'push' || github.event_name == 'workflow_dispatch') && github.ref == 'refs/heads/main' }}";
const npmPrimary =
  "key: npm-download-v2-${{ runner.os }}-lock-${{ hashFiles('package-lock.json') }}";
const npmSeedPrefix = "npm-download-v2-${{ runner.os }}-seed-main-";
const workflows = ["ci.yml", "cd-npm-publish-proof.yml"];

function read(name) {
  return readFileSync(join(root, ".github/workflows", name), "utf8");
}

function steps(jobBody) {
  return jobBody.split(/\n {6}- (?=name:|uses:)/);
}

// ci.yml job ids are hyphenated. CD job ids also use underscores
// (`preview_smoke`, `main_ci`). A file with one job stays one body.
function workflowJobs(name, text) {
  const section = text.split("\njobs:\n")[1];
  if (section === undefined) {
    return [{ id: name, body: text }];
  }
  const jobs = [
    ...section.matchAll(
      /^ {2}([a-z][a-z0-9_-]*):\n([\s\S]*?)(?=^ {2}[a-z][a-z0-9_-]*:\n|(?![\s\S]))/gm,
    ),
  ].map((match) => ({ id: match[1], body: match[2] }));
  if (jobs.length < 2) {
    return [{ id: name, body: text }];
  }
  return jobs;
}

/** The job's one `npm ci` follows a cache restore, and nothing in it saves. */
function assertInventoryGateRestoresOnly(chunks, installs, body, id) {
  assert.equal(installs.length, 1, id);
  const restore = chunks[installs[0].at - 1] ?? "";
  assert.ok(
    restore.includes(
      "actions/cache/restore@55cc8345863c7cc4c66a329aec7e433d2d1c52a9",
    ),
    id,
  );
  assert.ok(restore.includes("path: .npm-cache"), id);
  assert.ok(restore.includes(npmPrimary), id);
  assert.ok(restore.includes(npmSeedPrefix), id);
  assert.equal(body.includes("actions/cache/save@"), false, id);
}

/** The nearest npm cache step before `npm ci` restores, and none after saves. */
function assertPreviewSmokeRestoresOnly(chunks, at, label) {
  const restore =
    [...chunks.slice(0, at)]
      .reverse()
      .find((step) => step.includes(npmPrimary)) ?? "";
  assert.ok(
    restore.includes(
      "actions/cache/restore@55cc8345863c7cc4c66a329aec7e433d2d1c52a9",
    ),
    label,
  );
  assert.ok(restore.includes("path: .npm-cache"), label);
  assert.ok(restore.includes(npmPrimary), label);
  assert.ok(restore.includes(npmSeedPrefix), label);
  assert.equal(
    chunks
      .slice(at + 1)
      .some(
        (step) =>
          step.includes(npmPrimary) && step.includes("actions/cache/save@"),
      ),
    false,
    label,
  );
}

/** The step before `npm ci` restores the cache; the steps after save and seed it. */
function assertInstallRestoresAndSavesWhenTrusted(chunks, at, label) {
  const restore = chunks[at - 1] ?? "";
  const save = chunks[at + 1] ?? "";
  assert.ok(
    restore.includes(
      "actions/cache/restore@55cc8345863c7cc4c66a329aec7e433d2d1c52a9",
    ),
    label,
  );
  assert.ok(restore.includes("path: .npm-cache"), label);
  assert.ok(restore.includes(npmPrimary), label);
  assert.ok(restore.includes(npmSeedPrefix), label);
  assert.ok(
    save.includes(
      "if: env.TRUSTED_CACHE_SAVE == 'true' && steps.npm-cache.outputs.cache-hit != 'true'\n",
    ),
    label,
  );
  assert.ok(save.includes("continue-on-error: true"), label);
  assert.ok(
    save.includes(
      "actions/cache/save@55cc8345863c7cc4c66a329aec7e433d2d1c52a9",
    ),
    label,
  );
  assert.ok(save.includes(npmPrimary), label);
  assert.equal(save.includes("seed-main"), false, label);
  assert.equal(save.includes("path: node_modules"), false, label);
  const seed = chunks[at + 2] ?? "";
  const log = chunks[at + 3] ?? "";
  const probe = chunks[at - 2] ?? "";
  assert.ok(probe.includes("id: npm-seed\n"), label);
  assert.ok(probe.includes("if: env.MAIN_CACHE_SEED == 'true'\n"), label);
  assert.ok(probe.includes("lookup-only: true"), label);
  assert.ok(probe.includes("path: .npm-cache"), label);
  assert.equal(
    probe.match(/key: (.+)/)?.[1],
    seed.match(/key: (.+)/)?.[1],
    label,
  );
  assert.ok(
    seed.includes(
      "if: env.MAIN_CACHE_SEED == 'true' && steps.npm-seed.outputs.cache-hit != 'true'\n",
    ),
    label,
  );
  assert.ok(
    seed.includes(
      `key: ${npmSeedPrefix}\${{ hashFiles('package-lock.json') }}`,
    ),
    label,
  );
  assert.ok(log.includes("node scripts/lib/ci-cache-seed.mjs"), label);
  assert.ok(log.includes("CACHE_NAME: npm"), label);
}

describe("trusted install caches", () => {
  it("saves only on main, merge_group, and workflow_dispatch of main", () => {
    for (const name of workflows) {
      const text = read(name);
      assert.ok(text.includes(trusted), name);
      assert.ok(text.includes(mainSeed), name);
      assert.ok(
        text.includes("NPM_CONFIG_CACHE: ${{ github.workspace }}/.npm-cache"),
        name,
      );
      assert.doesNotMatch(text, /actions\/setup-node|setup-node/, name);
      assert.doesNotMatch(text, /path: node_modules/, name);
    }
  });

  it("restores the lockfile npm cache and saves it only when trusted", () => {
    for (const name of workflows) {
      const text = read(name);
      const jobs = workflowJobs(name, text);
      let installsSeen = 0;
      for (const { id, body } of jobs) {
        const chunks = steps(body);
        const installs = chunks
          .map((step, at) => ({ step, at }))
          .filter(({ step }) => /\n {8}run: npm ci\b/.test(`\n${step}`));
        installsSeen += installs.length;
        if (id === "workflow-inventory-gate") {
          // contents: read only, so this job restores and does not save.
          assertInventoryGateRestoresOnly(chunks, installs, body, id);
          continue;
        }
        for (const { at } of installs) {
          const label = `${name}:${id}`;
          if (id === "preview_smoke") {
            // Restores npm, then chrome and mise, then npm ci. The build
            // job saves the npm cache. This job does not.
            assertPreviewSmokeRestoresOnly(chunks, at, label);
            continue;
          }
          assertInstallRestoresAndSavesWhenTrusted(chunks, at, label);
        }
      }
      assert.ok(installsSeen > 0, name);
    }
  });

  it("skips exact mise hits while independently seeding main from one writer", () => {
    for (const [file, job] of [
      ["ci.yml", "typescript-build"],
      ["ci.yml", "rust-build"],
      ["cd-npm-publish-proof.yml", "proof"],
    ]) {
      const body = read(file)
        .split(`\n  ${job}:\n`)[1]
        .split(/\n {2}[\w-]+:\n/)[0];
      const chunks = steps(body);
      const writer = job === "rust-build" ? " && matrix.shard == 0" : "";
      const conditions = chunks
        .filter((step) => step.startsWith("name: Save mise "))
        .map((step) => step.match(/\n +if: (.+)/)?.[1]);
      assert.deepEqual(conditions, [
        `env.TRUSTED_CACHE_SAVE == 'true'${writer} && steps.mise-cache.outputs.cache-hit != 'true'`,
        `env.MAIN_CACHE_SEED == 'true'${writer}`,
      ]);
    }
  });

  it("tunes mise and saves the Rust cache only on trusted refs", () => {
    const ci = read("ci.yml");
    const rust = ci.split("\n  rust-build:\n")[1].split("\n  typescript:\n")[0];
    const rustSteps = steps(rust);
    const cache = rustSteps.find((step) =>
      step.includes("Swatinem/rust-cache@"),
    );
    assert.ok(cache?.includes("prefix-key: v0-rust"));
    assert.ok(cache?.includes("shared-key: ${{ github.job }}"));
    assert.ok(
      cache?.includes(
        "save-if: ${{ env.TRUSTED_CACHE_SAVE == 'true' && matrix.shard == 0 }}",
      ),
    );
    assert.equal(cache?.includes("lookup-only: true"), false);
    assert.ok(
      cache?.includes("workspaces: . -> ../../../.cache/packages/cargo-target"),
    );
    assert.ok(rust.includes("CACHE_NAME: rust"));
    assert.ok(rust.includes("CACHE_PROBE_DIR"));
    for (const name of workflows) {
      const text = read(name);
      const mise = text
        .split("\n")
        .filter((line) => line.includes("jdx/mise-action@"));
      assert.ok(mise.length > 0, name);
      assert.ok(text.includes("cache: true"), name);
      assert.ok(text.includes("cache_save: false"), name);
      assert.ok(text.includes("mise-v1-nosave-${{ github.run_id }}"), name);
      assert.equal(
        text.includes("cache_save: ${{ env.TRUSTED_CACHE_SAVE }}"),
        false,
        name,
      );
      const saves = text
        .split("\n")
        .filter((line) => line.includes("actions/cache/save@"));
      assert.ok(saves.length > 0, name);
      assert.ok(text.includes("if: env.TRUSTED_CACHE_SAVE == 'true'"), name);
      assert.ok(text.includes("if: env.MAIN_CACHE_SEED == 'true'"), name);
      assert.ok(text.includes("mise-v2-${{ runner.os }}-seed-main-"), name);
      assert.ok(text.includes("node scripts/lib/ci-cache-seed.mjs"), name);
      assert.doesNotMatch(text, /path: node_modules/, name);
    }
  });
});

describe("CodeQL Gradle module cache", () => {
  it("restores Gradle modules for CodeQL and saves them only from main monitoring", () => {
    const codeql = read("codeql.yml");
    const analyze = codeql.split("\n  analyze:\n")[1].split("\n  analyze-")[0];
    const chunks = steps(analyze);
    const at = (name) => chunks.findIndex((step) => step.includes(name));
    const restore = chunks[at("name: Restore Gradle dependency cache")] ?? "";
    const compile = chunks[at("name: Compile Android production")] ?? "";
    const save = chunks[at("name: Save Gradle dependency cache")] ?? "";
    const gradle = /gradle-(\d+\.\d+(?:\.\d+)?)-bin\.zip/.exec(codeql)?.[1];
    assert.ok(gradle);
    const prefix = `gradle-modules-v1-\${{ runner.os }}-gradle-${gradle}-`;
    assert.ok(
      at("Restore Gradle") < at("Compile Android production") &&
        at("Compile Android production") < at("Save Gradle") &&
        at("Save Gradle") < at("name: Analyze\n"),
    );
    assert.ok(restore.includes("id: gradle-cache"));
    assert.ok(restore.includes("if: matrix.language == 'java-kotlin'\n"));
    assert.ok(
      restore.includes(
        "actions/cache/restore@55cc8345863c7cc4c66a329aec7e433d2d1c52a9",
      ),
    );
    assert.ok(restore.includes("path: ~/.gradle/caches/modules-2\n"));
    assert.ok(
      restore.includes(
        `key: ${prefix}\${{ hashFiles('apps/android/android/**/*.gradle.kts', 'apps/android/android/**/gradle.properties', 'apps/android/android/**/libs.versions.toml', 'apps/android/android/**/*.lockfile') }}\n`,
      ),
    );
    assert.ok(
      restore.trimEnd().endsWith(`restore-keys: |\n            ${prefix}`),
    );
    // Retry 429/5xx per repository request; never bypass the cache.
    assert.ok(
      compile.includes("-Dorg.gradle.internal.repository.max.tentatives=5"),
    );
    assert.ok(
      compile.includes("-Dorg.gradle.internal.repository.initial.backoff=2000"),
    );
    assert.equal(compile.includes("--refresh-dependencies"), false);
    assert.ok(
      save.includes(
        "if: ${{ matrix.language == 'java-kotlin' && !inputs.source_sha && github.ref == 'refs/heads/main' && (github.event_name == 'schedule' || github.event_name == 'workflow_dispatch') && steps.gradle-cache.outputs.cache-hit != 'true' }}\n",
      ),
    );
    assert.ok(
      save.includes(
        "actions/cache/save@55cc8345863c7cc4c66a329aec7e433d2d1c52a9",
      ),
    );
    assert.ok(save.includes("path: ~/.gradle/caches/modules-2\n"));
    assert.ok(
      save.includes("key: ${{ steps.gradle-cache.outputs.cache-primary-key }}"),
    );
    assert.equal(codeql.split("actions/cache/save@").length, 2);
    assert.doesNotMatch(codeql, /uses:\s+actions\/cache@/);
    // The java row keeps the default ten-minute timeout.
    const java = analyze
      .split("- language: java-kotlin\n")[1]
      .split("\n          #")[0];
    assert.equal(java.includes("timeout:"), false);
    assert.ok(analyze.includes("timeout-minutes: ${{ matrix.timeout || 10 }}"));
  });
});
