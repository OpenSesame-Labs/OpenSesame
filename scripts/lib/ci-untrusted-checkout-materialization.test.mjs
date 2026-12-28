import { describe, expect, it } from "vitest";
import { checkouts, readWorkflow } from "./ci-checkout.test-support.mjs";

const trusted = "${{ github.workflow_sha }}";
describe.each([
  ["pr-visual-evidence", "evidence", "base", "pr-visual-materialize-head.sh"],
  [
    "pr-rust-security-evidence",
    "evidence",
    ".ci-tools",
    "materialize-git-sha.sh",
  ],
  ["ci-dev-checks", "artifact-smoke", ".ci-control", "materialize-git-sha.sh"],
])("%s untrusted checkout", (name, jobName, path, script) => {
  const job = readWorkflow(name).workflow.jobs[jobName];
  const steps = checkouts(job);

  it("checks out only the control tree and materializes the candidate separately", () => {
    expect(steps).toHaveLength(1);
    expect(steps[0].with.path).toBe(path);
    expect(job.steps.some((step) => step.run?.includes(script))).toBe(true);
  });
  it("refuses unsafe checkout and credential persistence", () => {
    expect(steps[0].with["persist-credentials"]).toBe(false);
    expect(steps[0].with["allow-unsafe-pr-checkout"]).toBe(false);
  });
});

it("installs the pinned Rust toolchain before materializing the pull-request head", () => {
  const job = readWorkflow("pr-rust-security-evidence").workflow.jobs.evidence;
  expect(checkouts(job).map((step) => step.with.ref)).toEqual([trusted]);
  expect(checkouts(job).every((step) => step.with.path !== "head")).toBe(true);
  expect(job.steps.map((step) => step.name ?? step.uses).slice(0, 5)).toEqual([
    "Check out trusted materialization helpers",
    "Park trusted helpers outside the workspace root",
    "Install the explicit pinned Rust toolchain",
    "Materialize the exact PR head without actions/checkout",
    "Run the hardcoded exact-head security matrix",
  ]);
});

it("materializes the admitted revision after parking the artifact-smoke helpers", () => {
  const job = readWorkflow("ci-dev-checks").workflow.jobs["artifact-smoke"];
  expect(checkouts(job).map((step) => step.with.ref)).toEqual([trusted]);
  const materialize = job.steps.find((step) =>
    step.name?.includes("Materialize the admitted candidate source"),
  );
  expect(materialize?.env?.TARGET_SHA).toBe(
    "${{ needs.admit.outputs.revision }}",
  );
  expect(materialize?.run).toContain("materialize-git-sha.sh");
  const park = job.steps.find((step) =>
    step.name?.includes("Park trusted helpers outside the candidate checkout"),
  );
  expect(park?.run).toContain('mv .ci-control "$RUNNER_TEMP/ci-control"');
});
