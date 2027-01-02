import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import test from "node:test";
import * as fixtures from "./candidate.test.fixtures.mjs";
import { GitHub, policyEntriesForTree } from "./lib/candidate-api.mjs";
import { POLICY, hash } from "./lib/candidate-policy.mjs";
import { Candidates } from "./lib/candidate-service.mjs";

const { control, source, temporary } = fixtures;

function fixtureApi(ctx, run) {
  const gate = (name) => ({
    id: 1,
    name,
    status: "completed",
    conclusion: "success",
    started_at: "2026-10-26T06:00:00Z",
    completed_at: "2026-10-26T09:00:00Z",
  });
  return {
    ctx,
    attempt: async (id) =>
      id === "100"
        ? run
        : {
            ...run,
            path: ".github/workflows/ci.yml",
            event: "push",
            head_sha: source,
            run_attempt: 2,
            status: "completed",
            conclusion: "success",
          },
    jobs: async (id) =>
      id === "100"
        ? [gate("build / Candidate build gate")]
        : ["TypeScript", "Bundle budgets", "Rust"].map(gate),
    main: async () => source,
    ancestor: async () => true,
    compatibleCi: async () => true,
    compatiblePolicy: async () => true,
  };
}

function fixture(
  producerPath = ".github/workflows/dev-nightly.yml",
  producerEvent = "schedule",
) {
  const ctx = {
    repository: POLICY.repository,
    token: "test-token",
    runId: "300",
    runAttempt: "1",
    workflow: ".github/workflows/release-weekly.yml",
    workflowSha: control,
    now: Date.parse("2026-10-26T12:00:00Z"),
  };
  const manifest = fixtures.manifest({ producerPath });
  const bytes = `${JSON.stringify(manifest)}\n`;
  const candidate = fixtures.candidateIdentity(hash(bytes));
  const run = {
    repository: { full_name: ctx.repository },
    head_repository: { full_name: ctx.repository },
    head_branch: "main",
    run_attempt: 1,
    path: producerPath,
    event: producerEvent,
    head_sha: control,
    status: "completed",
    conclusion: "success",
    run_started_at: "2026-10-26T06:00:00Z",
    updated_at: "2026-10-26T10:00:00Z",
  };
  const api = fixtureApi(ctx, run);
  let attestations = 0;
  const download = async ({ destination }) => {
    for (const payload of manifest.payloads) {
      await mkdir(dirname(join(destination, payload.path)), {
        recursive: true,
      });
      await writeFile(join(destination, payload.path), payload.path);
    }
    await writeFile(join(destination, "candidate.json"), bytes);
    return {
      created_at: "2026-10-26T08:00:00Z",
      expires_at: "2026-11-30T08:00:00Z",
    };
  };
  const service = new Candidates(ctx, {
    api,
    download,
    provenance: async () => {
      attestations++;
    },
  });
  return {
    service,
    candidate,
    run,
    api,
    ctx,
    attestations: () => attestations,
  };
}

test("acceptance verifies original build provenance after exact source and package checks", async (t) => {
  const fixtureData = fixture();
  await fixtureData.service.verify(fixtureData.candidate, await temporary(t));
  assert.equal(fixtureData.attestations(), 1);
});

test("same-run completed build gate is accepted before controller completion", async (t) => {
  const data = fixture();
  data.ctx.runId = "100";
  data.run.status = "in_progress";
  data.run.conclusion = null;
  await data.service.verify(data.candidate, await temporary(t));
  assert.equal(data.attestations(), 1);
});

test("a workflow_run continuation can produce only through the trusted dev qualifier", async (t) => {
  const data = fixture(
    ".github/workflows/dev-nightly-qualify.yml",
    "workflow_run",
  );
  await data.service.verify(data.candidate, await temporary(t));
  assert.equal(data.attestations(), 1);

  for (const [path, event] of [
    [".github/workflows/dev-nightly-qualify.yml", "workflow_dispatch"],
    [".github/workflows/dev-nightly.yml", "workflow_run"],
  ]) {
    const rejected = fixture(path, event);
    await assert.rejects(
      rejected.service.verify(rejected.candidate, await temporary(t)),
      /Workflow event is not trusted/,
    );
    assert.equal(rejected.attestations(), 0);
  }
});

test("producer events come from own policy keys only; inherited names are untrusted paths", async (t) => {
  for (const path of [
    "__proto__",
    "constructor",
    "toString",
    "hasOwnProperty",
    undefined,
  ]) {
    const rejected = fixture();
    rejected.run.path = path;
    await assert.rejects(
      rejected.service.verify(rejected.candidate, await temporary(t)),
      /Workflow path is not trusted/,
    );
    assert.equal(rejected.attestations(), 0);
  }
  // GitHub reports the workflow file with its ref suffix; the key is the file.
  const suffixed = fixture();
  suffixed.run.path = ".github/workflows/dev-nightly.yml@refs/heads/main";
  await suffixed.service.verify(suffixed.candidate, await temporary(t));
  assert.equal(suffixed.attestations(), 1);
});

test("cross-run incomplete or failed controller cannot authorize reuse", async (t) => {
  for (const status of ["in_progress", "completed"]) {
    const data = fixture();
    data.run.status = status;
    data.run.conclusion = "failure";
    await assert.rejects(
      data.service.verify(data.candidate, await temporary(t)),
      /attempt did not succeed/,
    );
    assert.equal(data.attestations(), 0);
  }
});

test("stale attempt, incompatible policy and missing producer gate fail before acceptance", async (t) => {
  const changes = [
    (data) => {
      data.run.run_attempt = 2;
    },
    (data) => {
      data.api.compatiblePolicy = async () => false;
    },
    (data) => {
      data.api.jobs = async () => [];
    },
  ];
  for (const change of changes) {
    const data = fixture();
    change(data);
    await assert.rejects(
      data.service.verify(data.candidate, await temporary(t)),
    );
    assert.equal(data.attestations(), 0);
  }
});

test("signature verification failure is a release failure, not a warning", async (t) => {
  const data = fixture();
  data.service.provenance = async () => {
    throw new Error("wrong signer");
  };
  await assert.rejects(
    data.service.verify(data.candidate, await temporary(t)),
    /wrong signer/,
  );
});

test("artifact age must fit the original run attempt and current retention", () => {
  const data = fixture();
  const check = (created_at, expires_at, reason) => {
    const artifact = { created_at, expires_at };
    assert.throws(() => data.service.artifactTime(artifact, data.run), reason);
  };
  check("2026-10-25T08:00:00Z", "2026-11-01T00:00:00Z", /earlier attempt/);
  check("2026-10-26T08:00:00Z", "2026-10-26T09:00:00Z", /expired/);
});

const apiContext = { repository: "owner/repo", token: "test" };
const ok = (body) => ({ ok: true, status: 200, json: async () => body });
const refused = (status) => ({ ok: false, status });

function answers(...list) {
  const urls = [];
  const fetcher = async (url) => {
    urls.push(new URL(url));
    const answer = list[Math.min(urls.length, list.length) - 1];
    if (answer instanceof Error) throw answer;
    return answer;
  };
  return { urls, api: new GitHub(apiContext, fetcher, 0) };
}

test("a job list is read in pages GitHub can build in time, and read whole", async () => {
  const jobs = Array.from({ length: 76 }, (_, id) => ({ id }));
  const sizes = [];
  const api = new GitHub(apiContext, async (url) => {
    const query = new URL(url).searchParams;
    const size = Number(query.get("per_page"));
    const start = (Number(query.get("page")) - 1) * size;
    sizes.push(size);
    return ok({ jobs: jobs.slice(start, start + size) });
  });
  assert.deepEqual(await api.jobs("1", "3"), jobs);
  assert.deepEqual(sizes, [30, 30, 30]);
});

test("a gateway error or a dropped connection is read again", async () => {
  const { api, urls } = answers(
    refused(502),
    new TypeError("terminated"),
    ok({ id: 1 }),
  );
  assert.deepEqual(await api.get("/releases"), { id: 1 });
  assert.equal(urls.length, 3);
});

test("a lasting gateway error still fails", async () => {
  const { api, urls } = answers(refused(502));
  await assert.rejects(api.get("/releases"), /failed \(502\): \/releases/);
  assert.equal(urls.length, 3);
});

test("a refusal is not tried again", async () => {
  for (const status of [401, 403, 404, 500]) {
    const { api, urls } = answers(refused(status), ok({}));
    await assert.rejects(api.get("/releases"), new RegExp(`\\(${status}\\)`));
    assert.equal(urls.length, 1);
  }
});

test("pagination reaching its safety bound fails instead of claiming a partial newest selection", async () => {
  const api = new GitHub(
    { repository: POLICY.repository, token: "test" },
    async () => ({
      ok: true,
      json: async () => ({
        workflow_runs: Array.from({ length: 100 }, (_, id) => ({ id })),
      }),
    }),
  );
  await assert.rejects(
    api.pages("/actions/workflows/ci.yml/runs", "workflow_runs"),
    /incomplete/,
  );
});

test("policy compatibility rejects added files as well as deleted or modified guard code", async () => {
  const initial = new Map([
    [".github/workflows/ci.yml", "blob1"],
    ["scripts/release/candidate.mjs", "blob2"],
  ]);
  const api = new GitHub({ workflowSha: "a".repeat(40) });
  api.policyEntries = async () => policyEntriesForTree(initial);
  api.tree = async () => initial;
  assert.equal(await api.compatiblePolicy("b".repeat(40)), true);
  for (const entries of [
    [...initial, [".github/workflows/new-release-gate.yml", "blob3"]],
    [...initial, [".github/workflows/new-release-gate.yaml", "blob3"]],
    [...initial, ["scripts/release/new-guard.mjs", "blob3"]],
    [...initial, ["tools/mutation/required-thresholds.json", "blob3"]],
    [
      [".github/workflows/ci.yml", "changed"],
      ["scripts/release/candidate.mjs", "blob2"],
    ],
    [[".github/workflows/ci.yml", "blob1"]],
  ]) {
    api.tree = async () => new Map(entries);
    assert.equal(await api.compatiblePolicy("b".repeat(40)), false);
  }
  api.tree = async () => new Map([...initial, ["docs/unrelated.md", "blob3"]]);
  assert.equal(await api.compatiblePolicy("b".repeat(40)), true);
});

test("CI helper additions, changes and removals invalidate the policy hash and earlier evidence", async () => {
  const original = new Map([
    [".github/workflows/ci.yml", "workflow"],
    ["scripts/ci/prepare-dbus.sh", "dbus-helper"],
    ["scripts/lib/ci-pages-build.mjs", "pages-helper"],
    ["scripts/lib/ci-bundle-shards.json", "shard-config"],
    ["scripts/lib/json-boundary.mjs", "json-helper"],
    ["scripts/lib/pr-signatures.mjs", "signature-helper"],
    ["scripts/lib/pages-release.mjs", "release-helper"],
    ["package.json", "qualification-commands"],
  ]);
  let control = original;
  const api = new GitHub({ workflowSha: "a".repeat(40) });
  api.policyEntries = async () => policyEntriesForTree(control);
  api.tree = async () => original;
  const originalHash = await api.policyHash();
  for (const path of [
    "scripts/ci/prepare-dbus.sh",
    "scripts/ci/new-helper.py",
    "scripts/lib/ci-pages-build.mjs",
    "scripts/lib/ci-bundle-shards.json",
    "scripts/lib/json-boundary.mjs",
    "scripts/lib/pr-signatures.mjs",
    "scripts/lib/pages-release.mjs",
    "package.json",
  ]) {
    control = new Map([...original, [path, "changed"]]);
    assert.notEqual(await api.policyHash(), originalHash);
    assert.equal(await api.compatiblePolicy("b".repeat(40)), false);
  }
  control = new Map(original);
  control.delete("scripts/ci/prepare-dbus.sh");
  assert.notEqual(await api.policyHash(), originalHash);
  assert.equal(await api.compatiblePolicy("b".repeat(40)), false);
  control = new Map([
    ...original,
    ["scripts/ci/prepare-dbus.test.mjs", "test-only"],
    ["scripts/lib/ci-pages-build.test.mjs", "test-only"],
  ]);
  assert.equal(await api.policyHash(), originalHash);
  assert.equal(await api.compatiblePolicy("b".repeat(40)), true);
});
