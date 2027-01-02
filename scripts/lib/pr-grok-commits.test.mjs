import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  assertGrokSignedRevisionRange,
  parseSignatureLogLine,
} from "../dev/grok-commit-guard.mjs";
import {
  assertCommitAgentAttribution,
  commitClaimsGrok,
  grokVerifiedReplayAttribution,
  recognizedAgentId,
} from "./agent-commit-attribution.mjs";
import { readWorkflow } from "./ci-checkout.test-support.mjs";
import { grokCoAuthorTrailer } from "./grok-commit-identity.mjs";
import { assertPrAgentAttribution } from "./pr-agent-attribution.mjs";
import { assertPrGrokCommits } from "./pr-grok-commits.mjs";
import { loadPrIntroducedCommits } from "./pr-introduced-commits.mjs";

const head = "a".repeat(40);
const pr = () => ({ head: { sha: head } });
const author = (name, email) => ({ name, email });
const claude = author("Claude", "noreply@anthropic.com");
const claudeFix = "fix\n\nCo-Authored-By: Claude <noreply@anthropic.com>";
const tyler = author(
  "Tyler Kendrick",
  "145080887+Tyler-R-Kendrick@users.noreply.github.com",
);
const cursor = author(
  "cursor[bot]",
  "206951365+cursor[bot]@users.noreply.github.com",
);
const dependabot = author(
  "dependabot[bot]",
  "49699333+dependabot[bot]@users.noreply.github.com",
);
const human = (name = "human") => author(name, "human@example.com");
const replay = (subject = "fix") => `${subject}\n\n${grokCoAuthorTrailer()}`;

function commit(
  author,
  message = "subject",
  { verified = true, sha = head } = {},
) {
  return {
    sha,
    commit: { author: { ...author }, message, verification: { verified } },
  };
}
const check = (entry) => () => assertCommitAgentAttribution(entry);
const review =
  (...entries) =>
  () =>
    assertPrAgentAttribution(pr(), entries, head);

describe("recognizedAgentId", () => {
  it("accepts Claude author and session", () => {
    const message =
      "fix\n\nCo-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>\nClaude-Session: https://claude.ai/code/session_x";
    expect(recognizedAgentId(commit(claude, message))).toBe("claude");
    expect(
      recognizedAgentId(commit(author("agent", claude.email), "fix")),
    ).toBe("claude");
  });
  it("accepts Tyler", () => {
    expect(recognizedAgentId(commit(tyler))).toBe("tyler");
  });
  it("accepts Grok co-author on cursor replay", () => {
    const entry = commit(cursor, replay());
    expect(recognizedAgentId(entry)).toBe("grok");
    expect(grokVerifiedReplayAttribution(entry)).toBe(true);
  });
  it("accepts Dependabot on its own identity, by email and not by name", () => {
    const bump = commit(
      dependabot,
      "build(deps): bump zod from 4.6.6 to 4.6.7",
    );
    expect(recognizedAgentId(bump)).toBe("dependabot");
    expect(check(bump)).not.toThrow();
    expect(recognizedAgentId(commit(human(dependabot.name)))).toBeUndefined();
  });
});

describe("assertCommitAgentAttribution", () => {
  const missingProof = /Grok attribution requires Grok Build proof/;
  it("rejects commits without attribution", () => {
    expect(check(commit(human("random")))).toThrow(
      /Agent attribution required/,
    );
  });
  it("rejects false Grok claims without proof", () => {
    expect(check(commit(human(), replay("oops")))).toThrow(missingProof);
  });
  it("accepts a verified replay under Tyler's account, and not an unverified one", () => {
    const message = replay();
    expect(check(commit(tyler, message))).not.toThrow();
    expect(check(commit(human(tyler.name), message))).toThrow(missingProof);
    expect(check(commit(tyler, message, { verified: false }))).toThrow(
      missingProof,
    );
  });
  it("accepts Grok claim with chunk-run proof", () => {
    const message = `${replay()}\n\nGrok-Build: work/grok-logs/slice.log`;
    expect(check(commit(human(), message))).not.toThrow();
  });
});

describe("assertPrAgentAttribution", () => {
  it("ignores main-only commits that pulls/commits would list", () => {
    const merge = commit(human("merge"), "subject", { sha: "b".repeat(40) });
    const introduced = () => commit(claude, claudeFix);
    expect(review(merge, introduced())).toThrow(/Agent attribution required/);
    expect(review(introduced())).not.toThrow();
  });
  it("lets a Dependabot pull request pass from its own branch once verified", () => {
    const bump = (verified) =>
      commit(dependabot, "build(deps): bump", { verified });
    expect(review(bump(true))).not.toThrow();
    expect(review(bump(false))).toThrow(/Verified signatures required/);
  });
  it("rejects unsigned introduced commits", () => {
    const unsigned = commit(claude, "subject", { verified: false });
    expect(review(unsigned)).toThrow(/Verified signatures required/);
  });
});

describe("commitClaimsGrok", () => {
  it("detects trailer without requiring other agents to claim Grok", () => {
    const claudeOnly = commit(claude);
    expect(commitClaimsGrok(claudeOnly)).toBe(false);
    expect(recognizedAgentId(claudeOnly)).toBe("claude");
  });
});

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
      cursor,
      replay("headline"),
    ],
    ["accepts Claude without Grok trailer", claude, claudeFix],
  ])("%s", (_, author, message) => {
    const commits = [commit(author, message)];
    expect(() => assertPrGrokCommits(pr(), commits, head)).not.toThrow();
  });
});

describe("ci-grok-commits workflow", () => {
  const {
    yaml: workflow,
    workflow: { jobs },
  } = readWorkflow("ci-grok-commits");

  it("pins setup-node to the published v7.2.0 commit", () => {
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
