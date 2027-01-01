import { overlapCast } from "@opensesame/os-domain";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  type CompilerCatalog,
  type PolicyDocument,
  PolicyDocumentSchema,
  type PolicyProfile,
  PolicyProfileSchema,
  compileDuressPolicy,
  defined,
  diffDuressPolicies,
  dryRunDuressPolicy,
  policyDigest,
  roundTripDuressPolicy,
} from "./index.js";

const catalog: CompilerCatalog = {
  ownerPrincipalRefs: ["owner-1"],
  organizationRefs: ["org-1"],
  vaultRefs: ["vault-1"],
  deviceBindingRefs: ["device-1"],
  compartmentRefs: ["comp-normal", "comp-decoy", "comp-restricted"],
  independentCompartmentRefs: ["comp-decoy", "comp-restricted"],
  routeRefs: ["route-alert-1"],
  peerRefs: ["peer-1"],
  providerActionRefs: [],
  recoveryPolicyRefs: ["recovery-1"],
  operationCeilingRefs: ["ceiling-restricted"],
  authorityRefs: ["host-authority-1"],
  durableStorage: true,
  alternateUnlockPaths: [],
};

const defaultProfile = {
  profileId: "profile-alert",
  label: "Alert only",
  scope: {
    ownerPrincipalRef: "owner-1",
    organizationRef: null,
    vaultRef: "vault-1",
    deviceBindingRef: "device-1",
    compartmentRefs: ["comp-normal"],
  },
  triggerKind: "application_code",
  effects: {
    presentation: "normal",
    presentationCompartmentRef: null,
    hold: { kind: "none" },
    alert: {
      routeRef: "route-alert-1",
      templateRef: "tpl-1",
      retainOutboxAcrossRemoval: false,
      maxRetries: 3,
      expiryMs: 3_600_000,
    },
    quarantinePeerRefs: [],
    providerRevocationRefs: [],
    removal: { kind: "none" },
    recoveryPolicyRef: null,
    operationCeilingRef: null,
  },
} satisfies PolicyProfile;

function shortAlert(templateRef: string) {
  const { alert } = defaultProfile.effects;
  return { ...alert, templateRef, maxRetries: 1, expiryMs: 60_000 };
}

function canary(templateRef: string): Partial<PolicyProfile> {
  return {
    profileId: "canary",
    triggerKind: "canary_activation",
    effects: {
      ...defaultProfile.effects,
      presentation: "unchanged",
      alert: shortAlert(templateRef),
      removal: {
        kind: "local_enumerated",
        resourceRefs: ["comp-normal"],
        preserveSealedOutbox: false,
        acceptUnrecoverability: true,
      },
    },
  };
}

function policy(profile: Partial<PolicyProfile> = {}, enabled = false) {
  return PolicyDocumentSchema.parse({
    schemaVersion: 1,
    policyId: "pol-1",
    revision: 1,
    enabled,
    profiles: [PolicyProfileSchema.parse({ ...defaultProfile, ...profile })],
  });
}

function expectDiagnostic(
  code: string,
  doc = policy(),
  overrides: Partial<CompilerCatalog> = {},
) {
  const result = compileDuressPolicy(doc, { ...catalog, ...overrides });
  expect(result.ok).toBe(false);
  if (!result.ok)
    expect(result.diagnostics.some((d) => d.code === code)).toBe(true);
}

describe("compileDuressPolicy", () => {
  it("accepts alert-only and never arms on import (AT-002)", () => {
    const doc = policy({}, true);
    const result = compileDuressPolicy(doc, catalog);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.armed).toBe(false);
      expect(result.exposures[0]?.admittedCompartmentRefs).toContain(
        "comp-normal",
      );
    }
    const dry = dryRunDuressPolicy(doc, catalog, {
      ownerConsent: false,
      rehearsalPassed: false,
      durableStorage: true,
      enrolledTriggers: false,
    });
    expect(dry.wouldArm).toBe(false);
    expect(dry.missingReadiness).toContain("owner_consent");
  });

  it("rejects decoy without independent keys", () => {
    expectDiagnostic(
      "independent_keys_required",
      policy({
        profileId: "decoy",
        effects: {
          ...defaultProfile.effects,
          presentation: "decoy",
          presentationCompartmentRef: "comp-normal",
          alert: null,
          operationCeilingRef: "ceiling-restricted",
        },
      }),
    );
  });

  it("rejects canary with removal", () => {
    expectDiagnostic("contradictory_actions", policy(canary("tpl-canary")));
  });

  it("rejects unknown fields that alter security interpretation", () => {
    const result = compileDuressPolicy(
      overlapCast({ ...policy(), silentBypass: true }),
      catalog,
    );
    expect(result.ok).toBe(false);
  });
});

describe("compileDuressPolicy additional codes", () => {
  it("flags stale_policy and retired_device", () => {
    expectDiagnostic("stale_policy", policy(), { minPolicyRevision: 9 });
    expectDiagnostic("retired_device", policy(), {
      retiredDeviceBindingRefs: ["device-1"],
    });
  });

  it("elevates assurance to verified_ready when catalog says so", () => {
    const doc = policy();
    const result = compileDuressPolicy(doc, {
      ...catalog,
      verifiedReadyEffects: ["alert", "presentation"],
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(
        result.assurances.some(
          (a) => a.effect === "alert" && a.level === "verified_ready",
        ),
      ).toBe(true);
    }
  });
});

describe("duress policy properties", () => {
  const limitedCatalog = {
    ...catalog,
    organizationRefs: [],
    compartmentRefs: ["comp-normal", "comp-decoy"],
    independentCompartmentRefs: ["comp-decoy"],
    peerRefs: [],
    authorityRefs: [],
  } satisfies CompilerCatalog;
  const profile = {
    ...defaultProfile,
    profileId: "alert",
    label: "Alert",
    effects: { ...defaultProfile.effects, alert: shortAlert("tpl") },
  };
  const doc: PolicyDocument = {
    schemaVersion: 1,
    policyId: "pol-prop",
    revision: 1,
    enabled: false,
    profiles: [profile],
  };

  it("rejects unknown security-altering fields", () => {
    fc.assert(
      fc.property(fc.string({ minLength: 1, maxLength: 32 }), (key) => {
        fc.pre(!Object.hasOwn(doc, key));
        const parsed = PolicyDocumentSchema.safeParse({ ...doc, [key]: true });
        expect(parsed.success).toBe(false);
      }),
      { numRuns: 50 },
    );
  });

  it("rejects oversized collections and strings", () => {
    const tooMany = Array.from({ length: 33 }, (_, i) => ({
      ...profile,
      profileId: `p-${i}`,
    }));
    const longLabel = { ...profile, label: "x".repeat(121) };
    for (const profiles of [tooMany, [longLabel]]) {
      const parsed = PolicyDocumentSchema.safeParse({ ...doc, profiles });
      expect(parsed.success).toBe(false);
    }
  });

  it("rejects scope expansion beyond catalog", () => {
    const compartmentRefs = ["comp-normal", "comp-foreign"];
    const scope = { ...profile.scope, compartmentRefs };
    const expanded = { ...doc, profiles: [{ ...profile, scope }] };
    expectDiagnostic("scope_mismatch", expanded, limitedCatalog);
  });

  it("composes conflict diagnostics without arming", () => {
    const profiles = [{ ...profile, ...canary("tpl") }];
    const conflict = { ...doc, enabled: true, profiles };
    const result = compileDuressPolicy(conflict, limitedCatalog);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.diagnostics.length).toBeGreaterThan(0);
  });

  it("policy digests are deterministic and ignore enabled", () => {
    const a = PolicyDocumentSchema.parse(doc);
    const b = PolicyDocumentSchema.parse({ ...doc, enabled: true });
    expect(policyDigest(a)).toBe(policyDigest(b));
    expect(policyDigest(a)).toBe(policyDigest(a));
  });

  it("yaml/json round-trip preserves digest", () => {
    const parsed = PolicyDocumentSchema.parse(doc);
    for (const format of ["json", "yaml"] as const) {
      const round = roundTripDuressPolicy(parsed, format);
      expect(policyDigest(round)).toBe(policyDigest(parsed));
    }
  });

  it("diff never claims arm or clear", () => {
    const before = PolicyDocumentSchema.parse(doc);
    const first = defined(before.profiles[0], "original profile");
    const after = PolicyDocumentSchema.parse({
      ...doc,
      revision: 2,
      enabled: true,
      profiles: [first, { ...first, profileId: "extra" }],
    });
    const diff = diffDuressPolicies(before, after);
    expect(diff.wouldArm).toBe(false);
    expect(diff.wouldClear).toBe(false);
    expect(diff.addedProfileIds).toContain("extra");
    expect(diff.revisionDelta).toBe(1);
  });
});
