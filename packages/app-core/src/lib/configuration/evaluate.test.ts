import type { OrganizationRole } from "@opensesame/os-domain";
import { describe, expect, it } from "vitest";
import { permitsApplicationScopes } from "../local-application-policy.js";
import {
  type EvaluationInput,
  evaluateDecision,
  localApplicationEvaluator,
  localPrefsEvaluator,
} from "./evaluate.js";
import { publicationBlocked, runSavedPolicyTests } from "./policy-tests.js";

function prefs(unlocked: boolean, principalId: string, operation = "edit") {
  return {
    resourceId: "prefs",
    principalId,
    operation,
    facts: { unlocked },
    policyRevision: "r1",
  };
}

describe("evaluateDecision", () => {
  it("returns deny when the vault is locked and indeterminate when coverage is missing", () => {
    const simulate = (input: EvaluationInput) =>
      evaluateDecision(localPrefsEvaluator, input, "simulate");
    expect(simulate(prefs(false, "p1")).decision).toBe("deny");
    const unknown = simulate(prefs(true, "p1", "mint-token"));
    expect(unknown.decision).toBe("indeterminate");
    expect(unknown.coverage.length).toBeGreaterThan(0);
  });

  it("ADV-14/15: application simulation uses permitsApplicationScopes and cannot mint tokens", () => {
    const roles: OrganizationRole[] = ["owner", "admin", "member"];
    const policy = [{ scope: "openid", roles }];
    function simulate(facts: EvaluationInput["facts"], resourceId = "app-1") {
      const result = evaluateDecision(
        localApplicationEvaluator,
        {
          resourceId,
          principalId: "p1",
          operation: "authorize",
          facts,
          policyRevision: "3",
        },
        "simulate",
      );
      expect(Object.keys(result).sort()).toEqual([
        "coverage",
        "decision",
        "missingFacts",
        "mode",
        "policyRevision",
        "rules",
      ]);
      return result;
    }
    const member = (scope: string) =>
      simulate({ role: "member", scopes: [scope], policy });
    const allow = member("openid");
    expect(allow.mode).toBe("simulate");
    expect(allow.decision).toBe(
      permitsApplicationScopes(policy, "member", ["openid"]) ? "allow" : "deny",
    );
    expect(member("records:read").decision).toBe("deny");
    expect(simulate({}, "downstream").decision).toBe("indeterminate");
  });
});

describe("saved policy tests", () => {
  function publish(id: string, name: string, unlocked: boolean) {
    return runSavedPolicyTests(
      [{ id, name, input: prefs(unlocked, "p"), expect: "allow" }],
      localPrefsEvaluator,
    );
  }

  it("blocks publication when an allow expectation fails", () => {
    const runs = publish("locked", "locked vault cannot edit", false);
    expect(runs[0]?.actual).toBe("deny");
    expect(publicationBlocked(runs)).toBe(true);
  });

  it("allows publication when the expected allow holds", () => {
    const runs = publish("open", "unlocked edit", true);
    expect(runs[0]?.actual).toBe("allow");
    expect(publicationBlocked(runs)).toBe(false);
  });
});
