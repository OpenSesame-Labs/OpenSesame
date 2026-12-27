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

  it("does not require the draft guard on a workflow that is not a pull request", () => {
    expect(
      findingsFor((doc) => {
        doc.on = { push: { branches: ["main"] } };
        delete doc.jobs.build.if;
      }),
    ).toEqual([]);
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
});

describe("negative controls: required-check reporters", () => {
  it("accepts required-check reporters that fail on drafts via always()", () => {
    const reporter = {
      if: "always()",
      "runs-on": "ubuntu-latest",
      permissions: { contents: "read" },
      steps: [
        {
          name: "Fail closed on draft pull requests",
          if: "github.event_name == 'pull_request' && github.event.pull_request.draft == true",
          run: 'echo "CI required result: draft or missing draft admission" >&2\nexit 1',
        },
        {
          uses: "actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1",
          if: "github.event_name != 'pull_request' || github.event.pull_request.draft == false",
        },
        {
          if: "github.event_name != 'pull_request' || github.event.pull_request.draft == false",
          run: "node scripts/lib/ci-required-result.mjs",
        },
      ],
    };
    expect(
      draftFindingsFor((doc) => {
        doc.jobs.reporter = reporter;
      }),
    ).toEqual([]);
    expect(
      draftFindingsFor((doc) => {
        doc.jobs.reporter = { ...reporter, if: draftGuard };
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
  });

  it("rejects a reporter whose later step still runs on a draft", () => {
    const failsFirst = {
      if: "github.event_name == 'pull_request' && github.event.pull_request.draft == true",
      run: 'echo "draft or missing draft admission" >&2\nexit 1',
    };
    for (const later of [
      { run: "node scripts/lib/ci-required-result.mjs" },
      { if: "always()", run: "node scripts/lib/ci-required-result.mjs" },
    ])
      expect(
        draftFindingsFor((doc) => {
          doc.jobs.reporter = { if: "always()", steps: [failsFirst, later] };
        }),
      ).toEqual(["job reporter is missing the pull request draft guard"]);
  });
});

describe("negative controls: the job draft guard", () => {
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
});

const targetGuard =
  "github.event_name != 'pull_request_target' || github.event.pull_request.draft == false";
const bothGuard =
  "(github.event_name != 'pull_request' && github.event_name != 'pull_request_target') || github.event.pull_request.draft == false";
const bothGuardUnwrapped =
  "github.event_name != 'pull_request_target' && github.event_name != 'pull_request' || github.event.pull_request.draft == false";
const jobFinding = "job build is missing the pull request draft guard";

/** A workflow triggered by `events`, whose one job runs under `condition`. */
const guardedBy = (events, condition) => (doc) => {
  doc.on = Object.fromEntries(events.map((name) => [name, { types: prTypes }]));
  if (condition === "") delete doc.jobs.build.if;
  else doc.jobs.build.if = condition;
};

describe("negative controls: pull_request_target drafts", () => {
  const target = ["pull_request_target"];

  it("still reports the privileged trigger itself", () => {
    expect(findingsFor(guardedBy(target, targetGuard))).toEqual([
      "uses the privileged pull_request_target trigger",
    ]);
  });

  it.each([
    targetGuard,
    bothGuard,
    "github.event_name != 'pull_request_target'",
    "github.event_name != 'pull_request_target' && success()",
  ])("accepts %s", (condition) => {
    expect(draftFindingsFor(guardedBy(target, condition))).toEqual([]);
  });

  it.each([
    draftGuard,
    "github.event_name != 'pull_request'",
    "github.event.pull_request.draft == false",
    `${targetGuard} || github.event_name == 'pull_request_target'`,
    `!(${targetGuard})`,
    "",
  ])("rejects %s", (condition) => {
    expect(draftFindingsFor(guardedBy(target, condition))).toEqual([
      jobFinding,
    ]);
  });
});

describe("negative controls: both pull request triggers", () => {
  const both = ["pull_request", "pull_request_target"];

  it.each([draftGuard, "github.event_name != 'pull_request'"])(
    "rejects a guard that covers one trigger: %s",
    (condition) => {
      expect(draftFindingsFor(guardedBy(both, condition))).toEqual([
        jobFinding,
      ]);
    },
  );

  it.each([
    bothGuard,
    bothGuardUnwrapped,
    "github.event_name != 'pull_request' && github.event_name != 'pull_request_target'",
  ])("accepts %s", (condition) => {
    expect(draftFindingsFor(guardedBy(both, condition))).toEqual([]);
  });

  it("accepts the two-trigger guard on pull_request alone", () => {
    expect(draftFindingsFor(guardedBy(["pull_request"], bothGuard))).toEqual(
      [],
    );
  });
});

it("requires edited only where CI checks the PR body and preserves draft guards", () => {
  const doc = parse(conforming);
  doc.on.pull_request.types.push("edited");
  expect(pullRequestDraftGuardFindings(doc)).toEqual([typesFinding]);
  doc.name = "CI";
  doc.jobs.changes = doc.jobs.build;
  doc.jobs.changes.steps = [
    { run: "node scripts/quality/pr-scope-gate.mjs --pr" },
  ];
  expect(pullRequestDraftGuardFindings(doc)).toEqual([]);
  doc.on.pull_request.types.pop();
  expect(pullRequestDraftGuardFindings(doc)).toHaveLength(1);
});
