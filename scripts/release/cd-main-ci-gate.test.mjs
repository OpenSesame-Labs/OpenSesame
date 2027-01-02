import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CI_WORKFLOW_PATH,
  REQUIRED_CHECK_NAMES,
  classifyRuns,
  failedChecks,
  readGateConfig,
  requireMainBranchRef,
  resolveAdmittedMainCiRun,
  waitForMainCi,
} from "./cd-main-ci-gate.mjs";

const sha = "a".repeat(40);
const repository = "OpenSesame-Labs/OpenSesame";

function run(extra = {}) {
  return {
    id: 10,
    path: CI_WORKFLOW_PATH,
    event: "push",
    head_branch: "main",
    status: "completed",
    conclusion: "success",
    head_sha: sha,
    head_repository: { full_name: repository },
    ...extra,
  };
}

function jobs(overrides = {}) {
  return REQUIRED_CHECK_NAMES.map((name) => ({
    name,
    status: "completed",
    conclusion: overrides[name] ?? "success",
  }));
}

function ci(runs, checks, laterRuns = runs) {
  const calls = { lists: 0, sleeps: 0 };
  const fetcher = async (url) => {
    if (String(url).includes("/jobs")) {
      if (!checks) throw new Error("Unexpected job lookup");
      return Response.json({ jobs: checks });
    }
    const poll = ++calls.lists;
    return Response.json({
      workflow_runs: poll === 1 ? runs : laterRuns,
    });
  };
  const config = { token: "test-token", repository, sha, intervalMs: 0 };
  const wait = (attempts = 2) =>
    waitForMainCi({ ...config, attempts }, fetcher, async () => {
      if (attempts === 1) throw new Error("should not sleep");
      calls.sleeps++;
    });
  return {
    calls,
    wait,
    resolve: () =>
      resolveAdmittedMainCiRun({ ...config, attempts: 2 }, fetcher),
  };
}

test("required check names stay the merge-queue contexts", () => {
  assert.deepEqual(REQUIRED_CHECK_NAMES, [
    "TypeScript",
    "Rust",
    "Bundle budgets",
  ]);
});

test("requireMainBranchRef fails fast off main", () => {
  for (const ref of [
    "refs/heads/cursor/cd-npm-cli-mise-vendor-ee3b-signed",
    "refs/pull/2541/merge",
  ]) {
    assert.throws(
      () => requireMainBranchRef(ref),
      /requires GITHUB_REF refs\/heads\/main/,
    );
  }
  assert.doesNotThrow(() => requireMainBranchRef("refs/heads/main"));
  assert.doesNotThrow(() => requireMainBranchRef(undefined));
});

test("gate config reads GH_TOKEN and rejects a short sha", () => {
  const env = { GITHUB_REPOSITORY: repository, GITHUB_SHA: sha };
  const parsed = readGateConfig({
    ...env,
    GH_TOKEN: "token",
    CI_GATE_ATTEMPTS: "3",
    CI_GATE_INTERVAL_MS: "0",
  });
  assert.equal(parsed.token, "token");
  assert.equal(parsed.attempts, 3);
  assert.equal(parsed.intervalMs, 0);
  assert.throws(
    () => readGateConfig(env),
    /GH_TOKEN or GITHUB_TOKEN is required/,
  );
  assert.throws(
    () => readGateConfig({ ...env, GITHUB_TOKEN: "token", GITHUB_SHA: "abc" }),
    /40 lowercase hex/,
  );
});

test("classifyRuns keeps a completed successful main push for this sha", () => {
  const classified = classifyRuns(
    [
      run({ id: 1, event: "workflow_dispatch" }),
      run({ id: 2, head_branch: "feature" }),
      run({ id: 3, head_sha: "b".repeat(40) }),
      run({ id: 4, conclusion: "failure" }),
      run({ id: 5, status: "in_progress", conclusion: null }),
      run({ id: 6, head_repository: { full_name: "other/repo" } }),
      run({ id: 7 }),
    ],
    sha,
    repository,
  );
  assert.deepEqual(
    classified.successful.map((entry) => entry.id),
    [7],
  );
  assert.equal(classified.completedFailure, true);
  assert.equal(classified.pending, true);
});

test("classifyRuns treats a cancelled main push as non-terminal", () => {
  const cancelled = run({ id: 1, conclusion: "cancelled" });
  for (const runs of [[cancelled], [cancelled, run({ id: 2 })]]) {
    const result = classifyRuns(runs, sha, repository);
    assert.deepEqual(
      result.successful.map(({ id }) => id),
      runs.length === 1 ? [] : [2],
    );
    assert.equal(result.completedFailure, false);
    assert.equal(result.pending, false);
  }
  for (const conclusion of ["failure", "timed_out", "action_required"]) {
    const classified = classifyRuns(
      [cancelled, run({ id: 3, conclusion })],
      sha,
      repository,
    );
    assert.equal(classified.completedFailure, true, conclusion);
    assert.deepEqual(classified.successful, []);
  }
});

test("failedChecks requires every required job to succeed", () => {
  assert.deepEqual(failedChecks(jobs()), []);
  const missing = jobs().filter(({ name }) => name !== "Rust");
  assert.match(failedChecks(missing).join(" "), /Rust missing/);
  const skipped = jobs({ "Bundle budgets": "skipped" });
  assert.match(
    failedChecks(skipped).join(" "),
    /Bundle budgets completed\/skipped/,
  );
});

test("waitForMainCi admits the sha after the push run succeeds", async () => {
  const pending = run({ status: "in_progress", conclusion: null });
  const { wait, calls } = ci([pending], jobs(), [run({ id: 42 })]);
  assert.deepEqual(await wait(), { runId: "42", sha });
  assert.equal(calls.sleeps, 1);
});

test("waitForMainCi keeps polling when the only matching run was cancelled", async () => {
  const { wait, calls } = ci([run({ conclusion: "cancelled" })]);
  await assert.rejects(wait(3), /did not succeed/);
  assert.equal(calls.lists, 3);
  assert.equal(calls.sleeps, 2);
});

test("waitForMainCi admits a later successful run when an earlier one was cancelled", async () => {
  const cancelled = run({ id: 1, conclusion: "cancelled" });
  const { wait } = ci([cancelled, run({ id: 77 })], jobs());
  assert.deepEqual(await wait(1), { runId: "77", sha });
});

test("waitForMainCi fails closed when a real failure accompanies a cancelled run", async () => {
  const { wait, calls } = ci([
    run({ id: 1, conclusion: "cancelled" }),
    run({ id: 2, conclusion: "failure" }),
  ]);
  await assert.rejects(wait(3), /completed without success/);
  assert.equal(calls.sleeps, 0);
});

test("waitForMainCi fails closed when the main push completed unsuccessfully", async () => {
  const { wait, calls } = ci([run({ conclusion: "failure" })]);
  await assert.rejects(wait(), /completed without success/);
  assert.equal(calls.sleeps, 0);
});

test("waitForMainCi rejects a successful run whose required check failed", async () => {
  const { wait } = ci([run()], jobs({ TypeScript: "failure" }));
  await assert.rejects(wait(3), /TypeScript completed\/failure/);
});

test("waitForMainCi keeps polling when no ci.yml run exists yet", async () => {
  const { wait, calls } = ci([]);
  await assert.rejects(wait(), /did not succeed/);
  assert.equal(calls.lists, 2);
});

test("resolveAdmittedMainCiRun returns the admitted run id in one pass", async () => {
  const { resolve } = ci([run({ id: 99 })], jobs());
  assert.deepEqual(await resolve(), { runId: "99", sha });
});
