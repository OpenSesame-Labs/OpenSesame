import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isString } from "../../lib/json-boundary.mjs";

export const ROOT = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../..",
);
export const POLICY = Object.freeze({
  schema_version: 1,
  repository: "OpenSesame-Labs/OpenSesame",
  branch: "main",
  enabled: true,
  retention_days: 35,
  dev_max_age_hours: 48,
  qualification_max_duration_hours: 24,
  source_walk_limit: 100,
  selection_attempt_limit: 100,
  page_limit: 20,
  ci_path: ".github/workflows/ci.yml",
  producers: {
    ".github/workflows/dev-nightly.yml": ["schedule", "workflow_dispatch"],
    ".github/workflows/dev-nightly-qualify.yml": ["workflow_run"],
    ".github/workflows/candidate-build.yml": ["schedule", "workflow_dispatch"],
    ".github/workflows/release-weekly.yml": ["schedule", "workflow_dispatch"],
  },
  // A selector only freezes one choice. Its continuation runs the checks under
  // workflow_run, so the continuation is what issues and holds every receipt.
  continuations: {
    ".github/workflows/dev-nightly-qualify.yml":
      ".github/workflows/dev-nightly.yml",
    ".github/workflows/release-weekly-qualify.yml":
      ".github/workflows/release-weekly.yml",
  },
  qualification_events: ["workflow_run"],
  stages: {
    dev: {
      workflow: ".github/workflows/dev-nightly-qualify.yml",
      gate: "Dev gate",
    },
    prerelease: {
      workflow: ".github/workflows/release-weekly-qualify.yml",
      gate: "Prerelease gate",
    },
    mutation: {
      workflow: ".github/workflows/release-weekly-qualify.yml",
      gate: "Release mutation gate",
    },
    security: {
      workflow: ".github/workflows/release-weekly-qualify.yml",
      gate: "Release security gate",
    },
  },
});

export const CI_RECIPE = [
  POLICY.ci_path,
  "package.json",
  "scripts/lib/ci-main-baseline.mjs",
  "scripts/lib/ci-required-result.mjs",
  "scripts/lib/ci-changed-areas.mjs",
  "scripts/lib/ci-affected-tests.mjs",
  "scripts/lib/ci-affected-builds.mjs",
  "scripts/lib/ci-affected-graph.mjs",
  "scripts/lib/ci-scoped-tests.mjs",
  "scripts/lib/ci-gates.mjs",
  "scripts/lib/json-boundary.mjs",
  "scripts/lib/pr-signatures.mjs",
  "scripts/lib/pages-release.mjs",
];

export function demand(condition, message) {
  if (!condition) throw new Error(message);
}

export function sha(value, label = "SHA") {
  demand(isString(value) && /^[a-f0-9]{40}$/.test(value), `Invalid ${label}`);
  return value;
}

export function identifier(value, label = "identifier") {
  const text = String(value ?? "");
  demand(
    /^[1-9][0-9]*$/.test(text) && Number.isSafeInteger(Number(text)),
    `Invalid ${label}`,
  );
  return text;
}

export function digest(value, label = "digest") {
  const text = String(value ?? "").replace(/^sha256:/, "");
  demand(/^[a-f0-9]{64}$/.test(text), `Invalid ${label}`);
  return text;
}

export function hash(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

export function timestamp(value, label = "timestamp") {
  const result = Date.parse(value);
  demand(Number.isFinite(result), `Invalid ${label}`);
  return result;
}

export function stageKey(stage, suite) {
  demand(
    ["dev", "prerelease", "release-qualified"].includes(stage),
    "Unknown qualification stage",
  );
  if (stage === "release-qualified") {
    demand(
      ["mutation", "security"].includes(suite),
      "Deep qualification requires an explicit suite",
    );
    return suite;
  }
  demand(!suite, "Unexpected qualification suite");
  return stage;
}

function workflowRunEvent(env) {
  try {
    return JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, "utf8"));
  } catch {
    demand(false, "Invalid workflow_run event payload");
  }
}

function validateWorkflowRun(env, workflow, workflowRunParents) {
  const expectedParent = workflowRunParents?.[workflow];
  demand(expectedParent, "Untrusted workflow_run continuation");
  const parentEvents = POLICY.producers[expectedParent];
  demand(parentEvents, "Untrusted workflow_run continuation");
  const event = workflowRunEvent(env);
  const run = event?.workflow_run;
  const trusted = (condition) =>
    demand(condition, "Untrusted workflow_run parent");
  trusted(event?.action === "completed");
  trusted(run?.conclusion === "success");
  trusted(run?.repository?.full_name === POLICY.repository);
  trusted(run?.head_repository?.full_name === POLICY.repository);
  trusted(run?.head_branch === POLICY.branch);
  trusted(parentEvents.includes(run?.event));
  trusted(run?.path === expectedParent);
}

export function context(
  env = process.env,
  { requireToken = true, events, workflows, workflowRunParents } = {},
) {
  demand(
    env.GITHUB_ACTIONS === "true",
    "Candidate operations require GitHub Actions",
  );
  demand(env.GITHUB_REPOSITORY === POLICY.repository, "Untrusted repository");
  demand(
    env.GITHUB_REF === "refs/heads/main",
    "Candidate controller must run from main",
  );
  const workflowRef = String(env.GITHUB_WORKFLOW_REF ?? "");
  const prefix = `${POLICY.repository}/`;
  demand(
    workflowRef.startsWith(prefix) && workflowRef.endsWith("@refs/heads/main"),
    "Untrusted workflow ref",
  );
  const workflow = workflowRef.slice(prefix.length, -"@refs/heads/main".length);
  demand(
    (
      workflows ?? [
        ...Object.keys(POLICY.producers),
        ".github/workflows/release-weekly.yml",
      ]
    ).includes(workflow),
    "Untrusted controller",
  );
  demand(
    (
      events ??
      POLICY.producers[workflow] ?? ["schedule", "workflow_dispatch"]
    ).includes(env.GITHUB_EVENT_NAME),
    "Untrusted controller event",
  );
  if (env.GITHUB_EVENT_NAME === "workflow_run")
    validateWorkflowRun(env, workflow, workflowRunParents);
  if (requireToken)
    demand(env.GH_TOKEN || env.GITHUB_TOKEN, "GitHub token is required");
  return {
    repository: POLICY.repository,
    token: env.GH_TOKEN || env.GITHUB_TOKEN,
    runId: identifier(env.GITHUB_RUN_ID),
    runAttempt: identifier(env.GITHUB_RUN_ATTEMPT),
    workflow,
    workflowRef,
    workflowSha: sha(env.GITHUB_WORKFLOW_SHA),
    now: Date.now(),
  };
}
