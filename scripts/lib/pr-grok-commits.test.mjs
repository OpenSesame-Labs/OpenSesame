import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  assertGrokSignedRevisionRange,
  parseSignatureLogLine,
} from "../dev/grok-commit-guard.mjs";
import { readWorkflow } from "./ci-checkout.test-support.mjs";
import { grokCoAuthorTrailer } from "./grok-commit-identity.mjs";
import { assertPrGrokCommits } from "./pr-grok-commits.mjs";
import { loadPrIntroducedCommits } from "./pr-introduced-commits.mjs";

const head = "a".repeat(40);

describe("loadPrIntroducedCommits", () => {
  it("uses compare baseRef...head", () => {
    const calls = [];
    const api = (path, paginate) => {
      calls.push({ path, paginate });
      if (path.includes("/pulls/")) {
        return {
          head: { sha: head },
          base: { ref: "main", sha: "c".repeat(40) },
        };
      }
      if (path.includes("compare/main...")) {
        return [{ commits: [{ sha: head }], total_commits: 1 }];
      }
      throw new Error(path);
    };
    const { commits } = loadPrIntroducedCommits("o/r", 9, head, api);
    expect(commits).toHaveLength(1);
    expect(calls.some((c) => c.path.includes("compare/main..."))).toBe(true);
  });
});

describe("assertPrGrokCommits (compat)", () => {
  it.each([
    [
      "accepts verified Grok replay with co-author trailer",
      "cursor[bot]",
      "206951365+cursor[bot]@users.noreply.github.com",
      `headline\n\n${grokCoAuthorTrailer()}`,
    ],
    [
      "accepts Claude without Grok trailer",
      "Claude",
      "noreply@anthropic.com",
      "fix\n\nCo-Authored-By: Claude <noreply@anthropic.com>",
    ],
  ])("%s", (_, name, email, message) => {
    const commits = [
      {
        sha: head,
        commit: {
          author: { name, email },
          message,
          verification: { verified: true },
        },
      },
    ];
    expect(() =>
      assertPrGrokCommits({ head: { sha: head } }, commits, head),
    ).not.toThrow();
  });
});

describe("ci-grok-commits workflow", () => {
  const {
    yaml: workflow,
    workflow: { jobs },
  } = readWorkflow("ci-grok-commits");

  it("pins setup-node to the published v5.0.0 commit", () => {
    expect(workflow).toContain(
      "actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce # v7.2.0",
    );
  });

  it("keeps the historical status context and runs agent attribution", () => {
    expect(workflow).toMatch(/^name: Grok signed commits$/m);
    expect(workflow).toMatch(/^ {4}name: Grok signed commits$/m);
    expect(workflow).toContain("scripts/release/check-pr-grok-commits.mjs");
  });

  it("reports the same result under the name the declared ruleset requires", () => {
    const declared = JSON.parse(
      readFileSync(
        new URL("../../ops/github/default-branch.json", import.meta.url),
        "utf8",
      ),
    )
      .rules.find((rule) => rule.type === "required_status_checks")
      .parameters.required_status_checks.map((check) => check.context);
    const names = Object.values(jobs).map((job) => job.name);
    // Both the historical name and the declared one are reported, so applying
    // the declared ruleset can never leave a required check pending.
    expect(names).toContain("Grok signed commits");
    expect(declared).toContain("Agent attribution");
    expect(names).toContain("Agent attribution");
    const mirror = jobs["agent-attribution"];
    expect(mirror.needs).toBe("grok-commits");
    // It runs even when the job it mirrors failed or was cancelled, for the
    // same pull requests, and passes only on that job's success.
    expect(mirror.if).toBe(`always() && (${jobs["grok-commits"].if})`);
    expect(mirror.permissions).toEqual({});
    expect(mirror.steps).toHaveLength(1);
    expect(mirror.steps[0].env).toEqual({
      RESULT: "${{ needs.grok-commits.result }}",
    });
    expect(mirror.steps[0].run).toBe('[ "$RESULT" = success ]');
  });
});

/** Signature log lines are parsed at the boundary, then checked as records. */
function parsedSignatureLines(lines) {
  const commits = [];
  for (const line of lines) {
    const parsed = parseSignatureLogLine(line);
    if (parsed !== undefined) {
      commits.push(parsed);
    }
  }
  return commits;
}

describe("grok-commit-guard parsing", () => {
  it("parses git log signature lines", () => {
    expect(parseSignatureLogLine("G noreply@x.ai")).toEqual({
      signature: "G",
      authorEmail: "noreply@x.ai",
    });
  });

  it("accepts a signed Grok commit line", () => {
    expect(() =>
      assertGrokSignedRevisionRange(
        parsedSignatureLines(["G noreply@x.ai", ""]),
      ),
    ).not.toThrow();
  });

  it("accepts a signed Claude author and rejects an unrecognised author", () => {
    expect(() =>
      assertGrokSignedRevisionRange(
        parsedSignatureLines(["G noreply@anthropic.com"]),
      ),
    ).not.toThrow();
    expect(() =>
      assertGrokSignedRevisionRange(
        parsedSignatureLines(["G human@example.com"]),
      ),
    ).toThrow(/Agent attribution required/);
  });
});
