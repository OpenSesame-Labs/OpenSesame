import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import {
  pullRequestDraftGuardFindings,
  workflowFindings,
} from "./workflow-security.mjs";

const draftGuard =
  "github.event_name != 'pull_request' || github.event.pull_request.draft == false";

const prTypes = [
  "opened",
  "synchronize",
  "reopened",
  "ready_for_review",
  "converted_to_draft",
];

const typesFinding =
  "pull_request types must be exactly [opened, synchronize, reopened, ready_for_review, converted_to_draft]";

const conforming = `
on:
  pull_request:
    types: [opened, synchronize, reopened, ready_for_review, converted_to_draft]
permissions: {}
jobs:
  build:
    if: ${draftGuard}
    runs-on: ubuntu-latest
    permissions:
      contents: read
    steps:
      - run: echo ok
`;

function findingsFor(mutate) {
  const doc = parse(conforming);
  mutate(doc);
  return workflowFindings(doc);
}

function draftFindingsFor(mutate) {
  const doc = parse(conforming);
  mutate(doc);
  return pullRequestDraftGuardFindings(doc);
}

describe("negative controls: draft pull requests", () => {
  it("accepts the pull_request types and the event-safe draft guard", () => {
    const doc = parse(conforming);
    expect(pullRequestDraftGuardFindings(doc)).toEqual([]);
    expect(workflowFindings(doc)).toEqual([]);
  });

  it("rejects pull_request types that are not exactly the enforced set", () => {
    expect(
      findingsFor((doc) => {
        delete doc.on.pull_request.types;
      }),
    ).toEqual([typesFinding]);
    expect(
      findingsFor((doc) => {
        doc.on = "pull_request";
      }),
    ).toEqual([typesFinding]);
    expect(
      findingsFor((doc) => {
        doc.on.pull_request.types = ["opened", "synchronize", "reopened"];
      }),
    ).toEqual([typesFinding]);
    expect(
      findingsFor((doc) => {
        doc.on.pull_request.types = [
          "ready_for_review",
          "opened",
          "synchronize",
          "reopened",
          "converted_to_draft",
        ];
      }),
    ).toEqual([typesFinding]);
    expect(
      findingsFor((doc) => {
        doc.on.pull_request.types = [
          "opened",
          "synchronize",
          "reopened",
          "ready_for_review",
        ];
      }),
    ).toEqual([typesFinding]);
  });

  it("accepts required-check reporters that fail on drafts via always()", () => {
    expect(
      draftFindingsFor((doc) => {
        doc.jobs.reporter = {
          if: "always()",
          "runs-on": "ubuntu-latest",
          permissions: { contents: "read" },
          steps: [
            {
              uses: "actions/checkout@fbc6f3992d24b796d5a048ff273f7fcc4a7b6c09",
            },
            { run: "node scripts/lib/ci-required-result.mjs" },
          ],
        };
      }),
    ).toEqual([]);
    expect(
      draftFindingsFor((doc) => {
        doc.jobs.reporter = {
          if: "always()",
          "runs-on": "ubuntu-latest",
          permissions: { contents: "read" },
          steps: [{ run: "echo noop" }],
        };
      }),
    ).toEqual(["job reporter is missing the pull request draft guard"]);
    expect(
      draftFindingsFor((doc) => {
        doc.jobs.reporter = {
          if: "always()",
          "runs-on": "ubuntu-latest",
          permissions: { contents: "read" },
          steps: [
            {
              run: "node scripts/lib/ci-required-result.mjs || npm ci && turbo build",
            },
          ],
        };
      }),
    ).toEqual(["job reporter is missing the pull request draft guard"]);
    expect(
      draftFindingsFor((doc) => {
        doc.jobs.reporter = {
          if: "always()",
          "runs-on": "ubuntu-latest",
          permissions: { contents: "read" },
          steps: [
            {
              uses: "actions/checkout@fbc6f3992d24b796d5a048ff273f7fcc4a7b6c09",
            },
            { uses: "docker://node:22" },
            { run: "node scripts/lib/ci-required-result.mjs" },
          ],
        };
      }),
    ).toEqual(["job reporter is missing the pull request draft guard"]);
  });

  it("rejects malformed quoted if conditions that hide top-level ||", () => {
    const jobFinding = "job build is missing the pull request draft guard";
    expect(
      findingsFor((doc) => {
        doc.jobs.build.if =
          "github.event_name != 'pull_request' && 'foo\\' || true || 'bar'";
      }),
    ).toEqual([jobFinding]);
  });

  it("rejects a job that can run on a draft pull request", () => {
    const jobFinding = "job build is missing the pull request draft guard";
    expect(
      findingsFor((doc) => {
        delete doc.jobs.build.if;
      }),
    ).toEqual([jobFinding]);
    expect(
      findingsFor((doc) => {
        doc.jobs.build.if = "github.event.pull_request.draft == false";
      }),
    ).toEqual([jobFinding]);
    expect(
      findingsFor((doc) => {
        doc.jobs.build.if = "always()";
      }),
    ).toEqual([jobFinding]);
    expect(
      findingsFor((doc) => {
        doc.jobs.build.if = `always() && (${draftGuard})`;
      }),
    ).toEqual([]);
    expect(
      findingsFor((doc) => {
        doc.jobs.report = {
          if: "github.event_name != 'pull_request'",
          "runs-on": "ubuntu-latest",
          permissions: { contents: "read" },
        };
      }),
    ).toEqual([]);
    expect(
      findingsFor((doc) => {
        doc.jobs.build.if =
          "github.event_name != 'pull_request' || github.event.pull_request.draft == true";
      }),
    ).toEqual([jobFinding]);
  });

  it("does not require the draft guard on a workflow that is not a pull request", () => {
    expect(
      findingsFor((doc) => {
        doc.on = { push: { branches: ["main"] } };
        delete doc.jobs.build.if;
      }),
    ).toEqual([]);
  });

  it("rejects a guard that is negated, disjoined, or only a substring", () => {
    const jobFinding = "job build is missing the pull request draft guard";
    const bypasses = [
      `${draftGuard} || github.event_name == 'pull_request'`,
      `github.event_name == 'pull_request' || (${draftGuard})`,
      `!(${draftGuard})`,
      `!( ${draftGuard} )`,
      `! (${draftGuard})`,
      `always() || (${draftGuard})`,
      `github.event_name != 'pull_request' && github.event.pull_request.draft == false || github.event_name == 'pull_request'`,
      `always() && ${draftGuard}`,
      `format('{0}', ${draftGuard})`,
      `prefix ${draftGuard}`,
      `${draftGuard}suffix`,
      "github.event_name == 'pull_request' && github.event.pull_request.draft == false",
      "github.event_name != 'pull_request' || something_else",
    ];
    for (const condition of bypasses)
      expect(
        findingsFor((doc) => {
          doc.jobs.build.if = condition;
        }),
        condition,
      ).toEqual([jobFinding]);
  });

  it("accepts an exclusion or a parenthesized guard as its own conjunction", () => {
    const accepted = [
      "github.event_name != 'pull_request' && success()",
      `(\n  ${draftGuard}\n)`,
      `\${{ ${draftGuard} }}`,
      `always() && ( ${draftGuard} )`,
      "github.event_name != 'pull_request' && github.event_name != 'pull_request_target'",
    ];
    for (const condition of accepted)
      expect(
        findingsFor((doc) => {
          doc.jobs.build.if = condition;
        }),
        condition,
      ).toEqual([]);
  });

  it("uses an event-safe guard for pull_request_target", () => {
    const jobFinding = "job build is missing the pull request draft guard";
    const targetGuard =
      "github.event_name != 'pull_request_target' || github.event.pull_request.draft == false";
    const bothGuard =
      "(github.event_name != 'pull_request' && github.event_name != 'pull_request_target') || github.event.pull_request.draft == false";
    const bothGuardUnwrapped =
      "github.event_name != 'pull_request_target' && github.event_name != 'pull_request' || github.event.pull_request.draft == false";

    expect(
      draftFindingsFor((doc) => {
        doc.on = { pull_request_target: { types: prTypes } };
        doc.jobs.build.if = targetGuard;
      }),
    ).toEqual([]);
    expect(
      findingsFor((doc) => {
        doc.on = { pull_request_target: { types: prTypes } };
        doc.jobs.build.if = targetGuard;
      }),
    ).toEqual(["uses the privileged pull_request_target trigger"]);
    expect(
      draftFindingsFor((doc) => {
        doc.on = { pull_request_target: { types: prTypes } };
        doc.jobs.build.if = bothGuard;
      }),
    ).toEqual([]);
    expect(
      draftFindingsFor((doc) => {
        doc.on = { pull_request_target: { types: prTypes } };
        doc.jobs.build.if = "github.event_name != 'pull_request_target'";
      }),
    ).toEqual([]);
    expect(
      draftFindingsFor((doc) => {
        doc.on = { pull_request_target: { types: prTypes } };
        doc.jobs.build.if =
          "github.event_name != 'pull_request_target' && success()";
      }),
    ).toEqual([]);

    const targetBypasses = [
      draftGuard,
      "github.event_name != 'pull_request'",
      "github.event.pull_request.draft == false",
      `${targetGuard} || github.event_name == 'pull_request_target'`,
      `!(${targetGuard})`,
      "",
    ];
    for (const condition of targetBypasses)
      expect(
        draftFindingsFor((doc) => {
          doc.on = { pull_request_target: { types: prTypes } };
          if (condition === "") delete doc.jobs.build.if;
          else doc.jobs.build.if = condition;
        }),
        condition || "(no if)",
      ).toEqual([jobFinding]);

    expect(
      draftFindingsFor((doc) => {
        doc.on = {
          pull_request: { types: prTypes },
          pull_request_target: { types: prTypes },
        };
        doc.jobs.build.if = draftGuard;
      }),
    ).toEqual([jobFinding]);
    expect(
      draftFindingsFor((doc) => {
        doc.on = {
          pull_request: { types: prTypes },
          pull_request_target: { types: prTypes },
        };
        doc.jobs.build.if = "github.event_name != 'pull_request'";
      }),
    ).toEqual([jobFinding]);
    expect(
      draftFindingsFor((doc) => {
        doc.on = {
          pull_request: { types: prTypes },
          pull_request_target: { types: prTypes },
        };
        doc.jobs.build.if = bothGuard;
      }),
    ).toEqual([]);
    expect(
      draftFindingsFor((doc) => {
        doc.on = {
          pull_request: { types: prTypes },
          pull_request_target: { types: prTypes },
        };
        doc.jobs.build.if = bothGuardUnwrapped;
      }),
    ).toEqual([]);
    expect(
      draftFindingsFor((doc) => {
        doc.on = {
          pull_request: { types: prTypes },
          pull_request_target: { types: prTypes },
        };
        doc.jobs.build.if =
          "github.event_name != 'pull_request' && github.event_name != 'pull_request_target'";
      }),
    ).toEqual([]);
    expect(
      draftFindingsFor((doc) => {
        doc.on = { pull_request: { types: prTypes } };
        doc.jobs.build.if = bothGuard;
      }),
    ).toEqual([]);
  });
});