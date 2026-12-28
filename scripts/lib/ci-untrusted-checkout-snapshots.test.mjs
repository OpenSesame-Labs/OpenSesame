import { describe, expect, it } from "vitest";
import { checkouts, readWorkflow } from "./ci-checkout.test-support.mjs";

const trusted = "${{ github.workflow_sha }}";
const snapshot = "${{ env.CANDIDATE_REVISION }}";
const admitted = "${{ needs.admit.outputs.revision }}";

const candidateReaders = [
  "bridge-untrusted",
  "pages-untrusted",
  "native-untrusted",
];

describe.each([
  {
    name: "candidate-build",
    readers: candidateReaders,
    count: 9,
    revision: "${{ needs.resolve.outputs.source_sha }}",
    tokens: ["accept-bridge", "manifest", "resolve"],
  },
  {
    name: "ci-prerelease-checks",
    readers: [
      "changes",
      "behavior-verification",
      "typescript-tests",
      "bundle",
      "ai-connections-e2e",
      "tailnet-browser-node-e2e",
      "device-inbox",
      "push-e2e",
      "device-identity-e2e",
      "tutorials-e2e",
      "live-join-e2e",
      "rust",
      "android-native",
      "apple-native",
      "mtls",
      "artifact-smoke",
    ],
    count: 37,
    revision: admitted,
    tokens: ["admission", "admit", "artifact-materialize", "receipt"],
  },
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
  it("allows only the named readers to check out the snapshot", () => {
    const selected = Object.keys(jobs).filter((id) =>
      checkouts(jobs[id]).some((step) => step.with.ref === snapshot),
    );
    expect(selected.sort()).toEqual([...readers].sort());
  });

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
      }
      if (name === "candidate-build") {
        expect(steps[0].with.path).toBe(".ci-control");
        expect(steps[1].with.path).toBe("src");
      }
      if (name === "ci-coverage" || name === "ci-release-checks") {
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

it("keeps prerelease smoke on the published archives", () => {
  const { jobs } = readWorkflow("ci-prerelease-checks").workflow;
  const materialize = jobs["artifact-materialize"];
  expect(JSON.stringify(materialize)).toContain("actions/upload-artifact@");
  expect(materialize.outputs.pages_archive).toBe(
    "${{ steps.layout.outputs.pages_archive }}",
  );
  const smoke = jobs["artifact-smoke"];
  expect(smoke.needs).toEqual(["admission", "artifact-materialize", "admit"]);
  expect(JSON.stringify(smoke)).toContain("actions/download-artifact@");
  expect(JSON.stringify(smoke)).toContain(
    "needs.artifact-materialize.outputs.pages_archive",
  );
  expect(JSON.stringify(smoke)).not.toContain("steps.candidate.outputs");
});

it("includes pages-release paths and restores helpers beside src", () => {
  const { jobs } = readWorkflow("candidate-build").workflow;
  const pagesRelease = [
    "/scripts/release/pages-release.mjs",
    "/scripts/lib/pages-release.mjs",
  ];
  for (const name of [...candidateReaders, "accept-bridge", "manifest"]) {
    const control = checkouts(jobs[name]).find(
      (step) => step.with.path === ".ci-control",
    );
    const lines = control.with["sparse-checkout"]
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
    expect(control.with["sparse-checkout-cone-mode"], name).toBe(false);
    expect(lines, name).toEqual(expect.arrayContaining(pagesRelease));
  }
  const pages = jobs["pages-untrusted"];
  const restore = pages.steps.find((step) =>
    step.name?.startsWith("Restore trusted helpers"),
  );
  expect(pages.defaults.run["working-directory"]).toBe("src");
  expect(restore.run).toBe(
    'mv "$RUNNER_TEMP/ci-control" "$GITHUB_WORKSPACE/.ci-control"',
  );
});
