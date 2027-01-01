import { fixtures } from "@opensesame/os-domain";
import { describe, expect, it } from "vitest";
import {
  type AuthorizationRequest,
  DEFAULT_VERIFIED_QUOTA,
  ProvisionalPolicy,
  type ProvisionalUsage,
} from "../index.js";

describe("ProvisionalPolicy", () => {
  const policy = new ProvisionalPolicy();

  const usage = (over: Partial<ProvisionalUsage>): ProvisionalUsage => ({
    temporaryProjects: 0,
    temporaryResources: 0,
    agents: 0,
    organizations: 0,
    oauthClients: 0,
    projects: 0,
    claims: 0,
    ...over,
  });

  const zeroQuota = () => ({
    maxTemporaryProjects: 0,
    maxTemporaryResources: 0,
    maxAgents: 0,
    maxOrganizations: 0,
    maxOAuthClients: 0,
    maxProjects: 0,
    maxClaims: 0,
  });

  function access(
    action: string,
    type: string,
    id: string,
    subject = "prn_x",
  ): AuthorizationRequest {
    return {
      subject: { type: "principal", id: subject },
      action,
      resource: { type, id },
    };
  }
  const tempProject = (subject = "prn_x") =>
    access("project.create_temporary", "project", "new", subject);
  it("allows provisional low-risk actions under quota", () => {
    const d = policy.evaluate(
      fixtures.provisionalPrincipal(),
      tempProject(),
      usage({}),
    );
    expect(d.effect).toBe("allow");
  });

  it("denies high-risk actions for provisional principals", () => {
    const d = policy.evaluate(
      fixtures.provisionalPrincipal(),
      access("grant.export_raw_credential", "grant", "g1"),
    );
    expect(d.effect).toBe("deny");
    expect(d.reasons).toContain("high_risk_requires_explicit_authority");
  });

  it("denies high-risk actions for verified principals too", () => {
    for (const action of [
      "organization.delete",
      "principal.merge",
      "grant.export_raw_credential",
      "admin.impersonate",
      "oauth.client.register_privileged",
      "claim.force_complete",
    ]) {
      const d = policy.evaluate(
        fixtures.verifiedPrincipal(),
        access(action, "organization", "org_1", "prn_v"),
      );
      expect(d.effect, action).toBe("deny");
      expect(d.reasons).toContain("high_risk_requires_explicit_authority");
    }
  });

  it.each([
    ["project.create_temporary", "temporaryProjects", "quota_projects"],
    ["resource.create_temporary", "temporaryResources", "quota_resources"],
    ["agent.register_ephemeral", "agents", "quota_agents"],
    ["project.create", "projects", "quota_projects"],
    ["claim.create", "claims", "quota_claims"],
  ] as const)(
    "maps %s to its exact provisional quota",
    (action, field, reason) => {
      const decision = new ProvisionalPolicy(zeroQuota()).evaluate(
        fixtures.provisionalPrincipal(),
        access(action, "resource", "new"),
        usage({ [field]: 0 }),
      );
      expect(decision).toEqual({
        effect: "deny",
        reasons: [`provisional_${reason}`, reason],
        obligations: ["upgrade_identity"],
      });
    },
  );

  it.each(["resource.read", "session.continue_anonymous"])(
    "allows the complete bounded provisional action set: %s",
    (action) => {
      expect(
        policy.evaluate(
          fixtures.provisionalPrincipal(),
          access(action, "resource", "existing"),
        ),
      ).toEqual({ effect: "allow", reasons: ["provisional_policy_allow"] });
    },
  );

  it("holds verified principals to a larger quota, not to none", () => {
    const request = tempProject("prn_v");
    const verified = fixtures.verifiedPrincipal();
    expect(
      policy.evaluate(verified, request, usage({ temporaryProjects: 4 }))
        .effect,
    ).toBe("allow");
    const d = policy.evaluate(
      verified,
      request,
      usage({ temporaryProjects: DEFAULT_VERIFIED_QUOTA.maxTemporaryProjects }),
    );
    expect(d).toEqual({ effect: "deny", reasons: ["quota_projects"] });
  });

  it("applies zero quotas when usage is omitted", () => {
    expect(
      new ProvisionalPolicy(zeroQuota()).evaluate(
        fixtures.provisionalPrincipal(),
        access("claim.create", "claim", "new"),
      ),
    ).toEqual({
      effect: "deny",
      reasons: ["provisional_quota_claims", "quota_claims"],
      obligations: ["upgrade_identity"],
    });
  });

  it.each([
    [
      "enforces quotas",
      tempProject(),
      { temporaryProjects: 3 },
      "provisional_quota_projects",
    ],
    [
      "caps live claims",
      access("claim.create", "claim", "*"),
      { claims: 8 },
      "provisional_quota_claims",
    ],
  ] as const)("%s", (_, request, counts, reason) => {
    const d = policy.evaluate(
      fixtures.provisionalPrincipal(),
      request,
      usage(counts),
    );
    expect(d.effect).toBe("deny");
    expect(d.reasons).toContain(reason);
  });

  it("caps organizations and OAuth clients for verified principals", () => {
    const verified = fixtures.verifiedPrincipal();
    const limits = DEFAULT_VERIFIED_QUOTA;
    for (const [request, field, below, limit, reason] of [
      [
        access("organization.create", "organization", "*", "prn_v"),
        "organizations",
        1,
        limits.maxOrganizations,
        "quota_organizations",
      ],
      [
        access("oauth.client.register", "oauth_client", "*", "prn_v"),
        "oauthClients",
        3,
        limits.maxOAuthClients,
        "quota_oauth_clients",
      ],
    ] as const) {
      const evaluate = (count: number) =>
        policy.evaluate(verified, request, usage({ [field]: count }));
      expect(evaluate(below).effect).toBe("allow");
      const denied = evaluate(limit);
      expect(denied.effect).toBe("deny");
      expect(denied.reasons).toContain(reason);
    }
  });

  it("allows a guest to create a standard project under quota", () => {
    const request = access("project.create", "project", "*");
    expect(
      policy.evaluate(fixtures.provisionalPrincipal(), request, usage({}))
        .effect,
    ).toBe("allow");
    const denied = policy.evaluate(
      fixtures.provisionalPrincipal(),
      request,
      usage({ projects: 3 }),
    );
    expect(denied.effect).toBe("deny");
    expect(denied.reasons).toContain("provisional_quota_projects");
    expect(denied.obligations).toContain("upgrade_identity");
  });

  it("gives a provisional principal no organization or client allowance", () => {
    for (const action of ["organization.create", "oauth.client.register"]) {
      const d = policy.evaluate(
        fixtures.provisionalPrincipal(),
        access(action, "organization", "*"),
        usage({}),
      );
      expect(d.effect, action).toBe("deny");
    }
  });

  it("allows unlisted low-risk actions for verified principals", () => {
    const d = policy.evaluate(
      fixtures.verifiedPrincipal(),
      access("resource.read", "resource", "res_1", "prn_v"),
    );
    expect(d.effect).toBe("allow");
    expect(d.reasons).toContain("assurance_not_provisional");
  });

  it("denies an unlisted action only for a provisional principal", () => {
    const request = access("resource.delete", "resource", "res_1");
    expect(policy.evaluate(fixtures.provisionalPrincipal(), request)).toEqual({
      effect: "deny",
      reasons: ["provisional_action_not_permitted", "resource.delete"],
    });
    expect(policy.evaluate(fixtures.verifiedPrincipal(), request)).toEqual({
      effect: "allow",
      reasons: ["assurance_not_provisional"],
    });
  });
});
