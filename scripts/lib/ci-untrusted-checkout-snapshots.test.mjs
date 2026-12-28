import { describe, expect, it } from "vitest";
import { checkouts, readWorkflow } from "./ci-checkout.test-support.mjs";

const trusted = "${{ github.workflow_sha }}";
const snapshot = "${{ env.CANDIDATE_REVISION }}";
const admitted = "${{ needs.admit.outputs.revision }}";

describe.each([
  {
    name: "ci-coverage",
    readers: ["coverage"],
    count: 3,
    revision: admitted,
    tokens: ["admit"],
  },
  {
    name: "native-platform-validation",
    readers: ["core", "cli", "release"],
    count: 7,
    revision: admitted,
    tokens: ["admit"],
  },
  {
    name: "ci-release-checks",
    readers: ["mutation", "security"],
    count: 7,
    revision: "${{ needs.admit-source.outputs.revision }}",
    tokens: ["admit", "admit-source", "record"],
  },
])("$name snapshot checkouts", ({ name, readers, count, revision, tokens }) => {
  const {
    yaml,
    workflow: { jobs },
  } = readWorkflow(name);
  it.each(readers)(
    "%s reads only the admitted snapshot without privileges",
    (reader) => {
      const job = jobs[reader];
      expect(job.permissions).toEqual({ contents: "read", actions: "read" });
      const serialized = JSON.stringify(job);
      for (const value of [
        "github.token",
        "secrets.",
        "id-token",
        "attestations",
      ])
        expect(serialized).not.toContain(value);
      expect(job.env.CANDIDATE_REVISION).toBe(revision);
      const steps = checkouts(job);
      expect(steps.map((step) => step.with.ref)).toEqual([trusted, snapshot]);
      if (name === "native-platform-validation") {
        expect(job.env.EXPECTED_HEAD).toBe("${{ inputs.source_sha }}");
      } else {
        expect(steps[1].with["fetch-depth"]).toBe(0);
        expect(steps[1].with.filter).toBe("blob:none");
      }
      if (name === "ci-release-checks")
        expect(steps[0].with["sparse-checkout"]).toContain("scripts/release");
    },
  );

  it("keeps token-bearing jobs on the workflow SHA", () => {
    const tokenJobs = Object.entries(jobs).filter(([, job]) =>
      JSON.stringify(job).includes("github.token"),
    );
    expect(tokenJobs.map(([key]) => key).sort()).toEqual(tokens);
    for (const [key, job] of tokenJobs) {
      expect(
        checkouts(job).map((step) => step.with.ref),
        key,
      ).toEqual([trusted]);
      expect(JSON.stringify(job), key).not.toContain("CANDIDATE_REVISION");
    }
  });

  it("disables unsafe checkout and credentials on every step", () => {
    const steps = Object.values(jobs).flatMap(checkouts);
    expect(steps).toHaveLength(count);
    for (const step of steps) {
      expect(step.with["persist-credentials"]).toBe(false);
      expect(step.with["allow-unsafe-pr-checkout"]).toBe(false);
      expect(step.with.ref).not.toContain("inputs.");
    }
    const blocks = yaml
      .split(/(?=^\s*-?\s*uses: actions\/checkout@)/m)
      .filter((block) => /uses:\s*actions\/checkout@/.test(block));
    expect(blocks).toHaveLength(count);
    for (const block of blocks) {
      const step = block.split(/\n\s*- /)[0];
      expect(step).toContain("allow-unsafe-pr-checkout: false");
      expect(step).toContain("persist-credentials: false");
      expect(step).not.toContain("inputs.source_sha");
    }
  });
});

it("limits native validation to admission and platform jobs", () => {
  expect(
    Object.keys(
      readWorkflow("native-platform-validation").workflow.jobs,
    ).sort(),
  ).toEqual(["admit", "cli", "core", "release"]);
});
it("keeps the reusable CodeQL job off the selected snapshot", () => {
  const { codeql } = readWorkflow("ci-release-checks").workflow.jobs;
  expect(codeql.steps).toBeUndefined();
  expect(JSON.stringify(codeql)).not.toContain("actions/checkout");
  expect(JSON.stringify(codeql)).not.toContain("CANDIDATE_REVISION");
});
