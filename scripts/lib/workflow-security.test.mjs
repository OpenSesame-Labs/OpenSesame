import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import {
  executableBodies,
  loadActionsFiles,
  pullRequestDraftGuardFindings,
  unpinnedUses,
  untrustedInterpolations,
  workflowFindings,
} from "./workflow-security.mjs";

const root = new URL("../../", import.meta.url);
const files = loadActionsFiles(root);
const workflows = files.filter((file) => file.kind === "workflow");

describe("checked-in workflows", () => {
  it("finds the workflows and the composite action", () => {
    expect(workflows.length).toBeGreaterThan(30);
    expect(files.some((file) => file.kind === "action")).toBe(true);
  });

  it("grant nothing at workflow level and declare permissions per job", () => {
    for (const { name, doc } of workflows)
      expect(workflowFindings(doc), name).toEqual([]);
  });

  it("pin every external action in workflows and composite actions", () => {
    for (const { name, text } of files)
      expect(unpinnedUses(text), name).toEqual([]);
  });

  it("never interpolate untrusted input into a composite action body", () => {
    for (const { name, doc } of files.filter((file) => file.kind === "action"))
      for (const body of executableBodies(doc))
        expect(untrustedInterpolations(body.text), name).toEqual([]);
  });

  it("reach the self-hosted runner only through the owner-only guard", () => {
    // This repository is public. A self-hosted runner executes whatever a
    // pull request contains, so the label may appear only where the guard
    // admits the owner's own same-repository branches.
    const users = workflows.filter(({ text }) => text.includes("self-hosted"));
    expect(users.map(({ name }) => name).sort()).toEqual([
      "ci-prerelease-checks.yml",
      "ci.yml",
    ]);
    for (const { name, text } of users) {
      expect(text, name).toContain('[ "$ACTOR" = "$OWNER" ]');
      expect(text, name).toContain('[ "$HEAD_REPO" = "$REPO" ]');
      expect(text, name).toContain('[ "$ENABLED" = "true" ]');
    }
  });
});

const draftGuard =
  "github.event_name != 'pull_request' || github.event.pull_request.draft == false";

const conforming = `
on:
  pull_request:
    types: [opened, synchronize, reopened, ready_for_review]
permissions: {}
jobs:
  build:
    if: ${draftGuard}
    runs-on: ubuntu-latest
    permissions:
      contents: read
    steps:
      - run: echo "$TITLE"
        env:
          TITLE: \${{ github.event.pull_request.title }}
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

describe("negative controls: permissions and triggers", () => {
  it("accepts untrusted input that arrives through env", () => {
    expect(workflowFindings(parse(conforming))).toEqual([]);
  });

  it("rejects inherited, blanket and workflow-level permissions", () => {
    expect(
      findingsFor((doc) => {
        doc.permissions = { contents: "read" };
      }),
    ).toEqual(["workflow-level permissions must be exactly {}"]);
    expect(
      findingsFor((doc) => {
        delete doc.permissions;
      }),
    ).toEqual(["workflow-level permissions must be exactly {}"]);
    expect(
      findingsFor((doc) => {
        delete doc.jobs.build.permissions;
      }),
    ).toEqual(["job build declares no permissions"]);
    expect(
      findingsFor((doc) => {
        doc.jobs.build.permissions = "write-all";
      }),
    ).toEqual(["job build uses the blanket write-all grant"]);
  });

  it("rejects pull_request_target and an unfiltered workflow_run", () => {
    // The pull_request draft guard is true for every pull_request_target
    // event, including drafts. Types and the job guard both fail.
    const targetFindings = [
      "uses the privileged pull_request_target trigger",
      "pull_request_target types must be exactly [opened, synchronize, reopened, ready_for_review]",
      "job build is missing the pull request draft guard",
    ];
    expect(
      findingsFor((doc) => {
        doc.on = { pull_request_target: null };
      }),
    ).toEqual(targetFindings);
    expect(
      findingsFor((doc) => {
        doc.on = ["pull_request_target"];
      }),
    ).toEqual(targetFindings);
    expect(
      findingsFor((doc) => {
        doc.on = { workflow_run: { workflows: ["CI"], types: ["completed"] } };
      }),
    ).toEqual(["workflow_run has no branches filter"]);
    expect(
      findingsFor((doc) => {
        doc.on = { workflow_run: { workflows: ["CI"], branches: ["main"] } };
      }),
    ).toEqual([]);
  });
});

describe("negative controls: script injection and pinning", () => {
  it("rejects untrusted input interpolated into a shell or script body", () => {
    const expressions = [
      "github.event.pull_request.title",
      "github.event.issue.body",
      "github.event.comment.body",
      "github.event.pull_request.head.ref",
      "github.event.head_commit.message",
      "github.event.commits[0].author.email",
      "github.event.workflow_run.head_branch",
      "github.head_ref",
      "github.ref_name",
      "inputs.tag",
      "github.event.inputs.tag",
    ];
    for (const expression of expressions) {
      expect(
        findingsFor((doc) => {
          doc.jobs.build.steps[0].run = `echo "\${{ ${expression} }}"`;
        }),
        expression,
      ).toEqual([`job build step 1 interpolates untrusted ${expression}`]);
    }
    expect(
      findingsFor((doc) => {
        doc.jobs.build.steps[0].with = {
          script: "core.info(`${{ github.event.issue.title }}`)",
        };
      }),
    ).toEqual([
      "job build step 1 interpolates untrusted github.event.issue.title",
    ]);
  });

  it("accepts the trusted contexts the workflows interpolate today", () => {
    const trusted = [
      "matrix.file",
      "needs.changes.result",
      "steps.push.outputs.digest",
      "runner.temp",
      "github.sha",
      "github.event.pull_request.number",
      "github.event.pull_request.head.sha",
      "github.event.workflow_run.head_sha",
    ];
    for (const expression of trusted)
      expect(untrustedInterpolations(`\${{ ${expression} }}`)).toEqual([]);
  });

  it("rejects a tag, a branch and a short SHA as an action pin", () => {
    expect(unpinnedUses("      - uses: actions/checkout@v5")).toEqual([
      "actions/checkout@v5",
    ]);
    expect(
      unpinnedUses("    uses: org/repo/.github/workflows/x.yml@main"),
    ).toEqual(["org/repo/.github/workflows/x.yml@main"]);
    expect(unpinnedUses("      - uses: actions/checkout@fbc6f39")).toEqual([
      "actions/checkout@fbc6f39",
    ]);
    expect(
      unpinnedUses(
        "      - uses: actions/checkout@fbc6f3992d24b796d5a048ff273f7fcc4a7b6c09 # v5.1.0\n    uses: ./.github/workflows/local.yml",
      ),
    ).toEqual([]);
  });
});

describe("negative controls: draft pull requests", () => {
  it("accepts the four pull_request types and the event-safe draft guard", () => {
    const doc = parse(conforming);
    expect(pullRequestDraftGuardFindings(doc)).toEqual([]);
    expect(workflowFindings(doc)).toEqual([]);
  });

  it("rejects pull_request types that are not exactly the ready-for-review set", () => {
    const typesFinding =
      "pull_request types must be exactly [opened, synchronize, reopened, ready_for_review]";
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
          "converted_to_draft",
        ];
      }),
    ).toEqual([typesFinding]);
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
    const types = ["opened", "synchronize", "reopened", "ready_for_review"];
    const jobFinding = "job build is missing the pull request draft guard";
    const targetGuard =
      "github.event_name != 'pull_request_target' || github.event.pull_request.draft == false";
    const bothGuard =
      "(github.event_name != 'pull_request' && github.event_name != 'pull_request_target') || github.event.pull_request.draft == false";
    const bothGuardUnwrapped =
      "github.event_name != 'pull_request_target' && github.event_name != 'pull_request' || github.event.pull_request.draft == false";

    expect(
      draftFindingsFor((doc) => {
        doc.on = { pull_request_target: { types } };
        doc.jobs.build.if = targetGuard;
      }),
    ).toEqual([]);
    expect(
      findingsFor((doc) => {
        doc.on = { pull_request_target: { types } };
        doc.jobs.build.if = targetGuard;
      }),
    ).toEqual(["uses the privileged pull_request_target trigger"]);
    expect(
      draftFindingsFor((doc) => {
        doc.on = { pull_request_target: { types } };
        doc.jobs.build.if = bothGuard;
      }),
    ).toEqual([]);
    expect(
      draftFindingsFor((doc) => {
        doc.on = { pull_request_target: { types } };
        doc.jobs.build.if = "github.event_name != 'pull_request_target'";
      }),
    ).toEqual([]);
    expect(
      draftFindingsFor((doc) => {
        doc.on = { pull_request_target: { types } };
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
          doc.on = { pull_request_target: { types } };
          if (condition === "") delete doc.jobs.build.if;
          else doc.jobs.build.if = condition;
        }),
        condition || "(no if)",
      ).toEqual([jobFinding]);

    expect(
      draftFindingsFor((doc) => {
        doc.on = {
          pull_request: { types },
          pull_request_target: { types },
        };
        doc.jobs.build.if = draftGuard;
      }),
    ).toEqual([jobFinding]);
    expect(
      draftFindingsFor((doc) => {
        doc.on = {
          pull_request: { types },
          pull_request_target: { types },
        };
        doc.jobs.build.if = "github.event_name != 'pull_request'";
      }),
    ).toEqual([jobFinding]);
    expect(
      draftFindingsFor((doc) => {
        doc.on = {
          pull_request: { types },
          pull_request_target: { types },
        };
        doc.jobs.build.if = bothGuard;
      }),
    ).toEqual([]);
    expect(
      draftFindingsFor((doc) => {
        doc.on = {
          pull_request: { types },
          pull_request_target: { types },
        };
        doc.jobs.build.if = bothGuardUnwrapped;
      }),
    ).toEqual([]);
    expect(
      draftFindingsFor((doc) => {
        doc.on = {
          pull_request: { types },
          pull_request_target: { types },
        };
        doc.jobs.build.if =
          "github.event_name != 'pull_request' && github.event_name != 'pull_request_target'";
      }),
    ).toEqual([]);
    expect(
      draftFindingsFor((doc) => {
        doc.on = { pull_request: { types } };
        doc.jobs.build.if = bothGuard;
      }),
    ).toEqual([]);
  });
});
