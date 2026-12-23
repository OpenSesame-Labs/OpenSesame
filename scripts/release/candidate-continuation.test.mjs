import assert from "node:assert/strict";
import { copyFile, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { verifyReceipt, writeReceipt } from "./lib/candidate-evidence.mjs";
import { POLICY, context } from "./lib/candidate-policy.mjs";
import { verifyPromotion } from "./lib/candidate-publication.mjs";
import { selectDev } from "./lib/candidate-selection.mjs";
import { Candidates } from "./lib/candidate-service.mjs";

const source = "a".repeat(40);
const control = "b".repeat(40);
const checksum = "1".repeat(64);
const candidate = {
  source_sha: source,
  candidate_id: `${source}-100-1`,
  run_id: "100",
  run_attempt: "1",
  artifact_id: "200",
  artifact_digest: checksum,
  payload_digest: checksum,
};
const DEV = ".github/workflows/dev-nightly-qualify.yml";
const WEEKLY = ".github/workflows/release-weekly-qualify.yml";
const file = (path) =>
  readFile(new URL(`../../${path}`, import.meta.url), "utf8");

async function temporary(t) {
  const directory = await mkdtemp(join(tmpdir(), "candidate-continuation-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

/** The context a continuation really gets: GitHub's own event, not a stub. */
async function continuation(directory, workflow, runId) {
  const event = join(directory, `event-${runId}.json`);
  await writeFile(
    event,
    JSON.stringify({
      action: "completed",
      workflow_run: {
        conclusion: "success",
        repository: { full_name: POLICY.repository },
        head_repository: { full_name: POLICY.repository },
        head_branch: "main",
        event: "workflow_dispatch",
        path: POLICY.continuations[workflow],
      },
    }),
  );
  return context(
    {
      GITHUB_ACTIONS: "true",
      GITHUB_REPOSITORY: POLICY.repository,
      GITHUB_REF: "refs/heads/main",
      GITHUB_EVENT_NAME: "workflow_run",
      GITHUB_EVENT_PATH: event,
      GITHUB_WORKFLOW_REF: `${POLICY.repository}/${workflow}@refs/heads/main`,
      GITHUB_WORKFLOW_SHA: control,
      GITHUB_RUN_ID: runId,
      GITHUB_RUN_ATTEMPT: "1",
      GH_TOKEN: "fake",
    },
    {
      events: POLICY.qualification_events,
      workflows: Object.keys(POLICY.continuations),
      workflowRunParents: POLICY.continuations,
    },
  );
}

/** A repository whose runs and stored receipts the real functions read. */
function world(directory) {
  const runs = new Map();
  const stored = new Map();
  const now = Date.now();
  const run = (ctx, event = "workflow_run") => {
    runs.set(ctx.runId, {
      id: Number(ctx.runId),
      repository: { full_name: POLICY.repository },
      head_repository: { full_name: POLICY.repository },
      head_branch: "main",
      head_sha: control,
      path: ctx.workflow,
      event,
      run_attempt: 1,
      status: "in_progress",
      conclusion: null,
      created_at: new Date(now - 7200000).toISOString(),
      updated_at: new Date(now - 60000).toISOString(),
    });
  };
  const gates = Object.values(POLICY.stages).map((stage, id) => ({
    id: id + 1,
    name: `qualify / ${stage.gate}`,
    status: "completed",
    conclusion: "success",
    started_at: new Date(now - 7200000).toISOString(),
    completed_at: new Date(now - 3600000).toISOString(),
  }));
  const service = (ctx) => ({
    ctx: { ...ctx, now },
    api: {
      attempt: async (id) => runs.get(id),
      jobs: async () => gates,
      main: async () => control,
      ancestor: async () => true,
      compatiblePolicy: async () => true,
    },
    admission: Candidates.prototype.admission,
    artifactTime: () => {},
    policyHash: async () => checksum,
    download: async ({ destination, expectedName }) => {
      await copyFile(
        stored.get(expectedName),
        join(destination, "receipt.json"),
      );
      return {};
    },
  });
  const issue = async (from, stage, suite, prerequisite) => {
    const written = await writeReceipt(from, {
      candidate,
      stage,
      suite,
      needs: { gate: { result: "success" } },
      directory: join(directory, `${stage}-${suite}`),
      prerequisite,
    });
    stored.set(written.receipt_name, written.receipt_path);
    const ref = {
      repository: POLICY.repository,
      stage,
      run_id: from.ctx.runId,
      run_attempt: "1",
      artifact_id: "500",
      artifact_digest: checksum,
    };
    return suite ? { ...ref, suite } : ref;
  };
  const finish = (id) =>
    Object.assign(runs.get(id), { status: "completed", conclusion: "success" });
  return { runs, run, service, issue, finish };
}

test("the continuations issue and accept every receipt from dev to release", async (t) => {
  const directory = await temporary(t);
  const data = world(directory);
  const dev = await continuation(directory, DEV, "300");
  data.run(dev);
  const nightly = data.service(dev);
  const devRef = await data.issue(nightly, "dev");
  data.finish("300");

  const weekly = await continuation(directory, WEEKLY, "400");
  data.run(weekly);
  const release = data.service(weekly);
  await release.admission("release-weekly-qualify");
  const options = { stage: "dev", maxAgeHours: POLICY.dev_max_age_hours };
  await verifyReceipt(release, devRef, candidate, options);
  const prerelease = await data.issue(release, "prerelease", undefined, devRef);
  for (const suite of ["mutation", "security"]) {
    const ref = await data.issue(
      release,
      "release-qualified",
      suite,
      prerelease,
    );
    await verifyReceipt(release, ref, candidate, {
      stage: "release-qualified",
      suite,
    });
  }
  // A nightly continuation holds no release authority, and the reverse.
  await assert.rejects(
    data.issue(nightly, "prerelease", undefined, devRef),
    /cannot issue/,
  );
  await assert.rejects(data.issue(release, "dev"), /cannot issue/);
});

test("a selector can neither issue a receipt nor authorize publication", async (t) => {
  const directory = await temporary(t);
  const data = world(directory);
  for (const [workflow, stage] of [
    [".github/workflows/dev-nightly.yml", "dev"],
    [".github/workflows/release-weekly.yml", "prerelease"],
  ]) {
    const selector = {
      ...(await continuation(directory, DEV, "600")),
      workflow,
    };
    data.run(selector, "workflow_dispatch");
    await assert.rejects(
      data.issue(data.service(selector), stage),
      /cannot issue/,
    );
    await assert.rejects(
      verifyPromotion(data.service(selector), candidate, directory, {}),
      /Only the weekly release qualification/,
    );
  }
});

test("release admission needs the real continuation event", async (t) => {
  const directory = await temporary(t);
  const data = world(directory);
  const weekly = await continuation(directory, WEEKLY, "400");
  const release = data.service(weekly);
  for (const event of ["schedule", "workflow_dispatch", "push"]) {
    data.run(weekly, event);
    await assert.rejects(release.admission("release-weekly-qualify"));
  }
  data.run(weekly);
  await release.admission("release-weekly-qualify");
  for (const controller of ["release-weekly", "constructor", "toString"])
    await assert.rejects(release.admission(controller), /policy/);
  release.api.compatiblePolicy = async () => false;
  await assert.rejects(
    release.admission("release-weekly-qualify"),
    /policy changed on main/,
  );
});

test("weekly selection reads receipts from the runs that recorded them", async (t) => {
  const directory = await temporary(t);
  const data = world(directory);
  data.run(await continuation(directory, DEV, "300"));
  data.finish("300");
  const service = data.service({ repository: POLICY.repository });
  service.admission = async () => {};
  const paths = [];
  service.api.pages = async (path) => {
    paths.push(path);
    return path.includes("/artifacts") ? [] : [data.runs.get("300")];
  };
  await assert.rejects(selectDev(service), /lacks one current-attempt/);
  assert.match(paths[0], /^\/actions\/workflows\/dev-nightly-qualify\.yml\//);
  data.runs.get("300").path = ".github/workflows/dev-nightly.yml";
  await assert.rejects(selectDev(service), /path is not trusted/);
});

test("every workflow that names its release caller names the one that calls it", async () => {
  for (const [child, parent] of Object.entries(POLICY.continuations)) {
    const name = (await file(parent)).match(/^name: (.+)$/m)[1];
    assert.ok(
      (await file(child)).includes(`workflows: ["${name}"]`),
      `${child} continues ${parent}`,
    );
  }
  const caller = `/${WEEKLY}@refs/heads/main`;
  for (const path of [
    ".github/workflows/codeql.yml",
    ".github/workflows/pwa-native-wasm.yml",
    "scripts/lib/native-wasm-proof.mjs",
  ]) {
    const text = await file(path);
    assert.ok(text.includes(caller), `${path} accepts its real caller`);
    assert.ok(!text.includes("/release-weekly.yml@"), `${path} is current`);
  }
  assert.ok(
    (await file(".github/workflows/release-weekly.yml")).includes(
      `--workflow ${POLICY.stages.dev.workflow} `,
    ),
  );
  const calls = await file(WEEKLY);
  for (const callee of [
    "ci-prerelease-checks",
    "ci-release-checks",
    "release-publish",
  ])
    assert.ok(calls.includes(`uses: ./.github/workflows/${callee}.yml`));
});
