import { CAPABILITY_CATALOG } from "@opensesame/app-core/lib/capabilities/catalog.js";
import { withoutPresetResidue } from "@opensesame/app-core/lib/capabilities/preset-residue.js";
import {
  PRESETS,
  presetToInstancePolicy,
} from "@opensesame/app-core/lib/capabilities/presets.js";
import {
  type CapabilityId,
  type EffectivePlan,
  FIXTURE_FACTS,
  type InstanceCapabilityPolicy,
  type ResolveInput,
  buildConsentReceipt,
  fixtureResolveInput,
  fixtureSelection,
  resolveComposition,
} from "@opensesame/capability-composition";
import { describe, expect, it } from "vitest";
import {
  EMPTY_DRAFT,
  applyPreset,
} from "../../screens/capabilities/CapabilityDraft.js";
import { distributionFromOwnership } from "./ownership.js";

function catalogPlans(overrides: Partial<ResolveInput>, consentAt?: string) {
  const input = fixtureResolveInput({
    ...overrides,
    catalog: CAPABILITY_CATALOG,
    distribution: distributionFromOwnership("selective"),
  });
  const before = resolveComposition(input);
  if (!input.installation) return { before, plan: before };
  const at = consentAt ?? input.facts.now;
  const receipt = buildConsentReceipt(before, input.catalog, at);
  return { before, plan: resolveComposition({ ...input, receipt }) };
}

function orgPolicy(
  prohibited: string[],
  presetProvenance: InstanceCapabilityPolicy["presetProvenance"] = {
    id: "organization",
    version: 2,
  },
  optional: readonly CapabilityId[] = [],
): InstanceCapabilityPolicy {
  return {
    schemaVersion: 1,
    kind: "InstanceCapabilityPolicy",
    instanceId: "inst-org",
    revision: "1",
    presetProvenance,
    capabilities: { default: "deny", required: [], optional, prohibited },
    network: { externalServices: "allow", allowedServiceOrigins: [] },
    updates: {
      unknownCapabilities: "deny",
      expandedExposure: "require-approval",
    },
  };
}

function planUnder(
  policy: InstanceCapabilityPolicy,
  selectedOptional: readonly CapabilityId[] = [],
): EffectivePlan {
  const installationId = "device-org-1";
  return catalogPlans({
    instancePolicy: policy,
    provenance: "same-origin-deployment",
    installationId,
    installation:
      selectedOptional.length === 0
        ? null
        : fixtureSelection({
            instanceId: "inst-org",
            installationId,
            basePolicyRevision: "1",
            revision: "1",
            acceptedRequired: [],
            selectedOptional,
          }),
    facts: {
      ...FIXTURE_FACTS,
      activeWorkerVariant: null,
      now: "2026-09-24T00:00:00.000Z",
    },
  }).plan;
}

describe("an operator withdraws a browser-local capability (ADR 0142)", () => {
  it("runs the always-on pair by default and leaves Identity off", () => {
    const plan = planUnder(orgPolicy([]));
    for (const id of ["identity.site-broker", "backup.git-remote"]) {
      expect(plan.capabilities[id]?.approved, id).toBe(true);
    }
    // Identity is an optional extension (ADR 0153), off until chosen.
    for (const id of ["identity.local-iam", "identity.siop"]) {
      expect(plan.capabilities[id]?.approved, id).toBe(false);
    }
  });

  it("withdrawing browser-local IAM takes SIOP with it, and leaves the rest", () => {
    const chosen = ["identity.local-iam", "identity.siop"] as const;
    const selected = (prohibited: string[]) =>
      planUnder(orgPolicy(prohibited, undefined, chosen), chosen);
    const on = selected([]);
    expect(on.capabilities["identity.local-iam"]?.approved).toBe(true);
    expect(on.capabilities["identity.siop"]?.approved).toBe(true);
    const plan = selected(["identity.local-iam"]);
    expect(plan.capabilities["identity.local-iam"]?.approved).toBe(false);
    expect(plan.capabilities["identity.siop"]?.approved).toBe(false);
    expect(plan.capabilities["identity.site-broker"]?.approved).toBe(true);
    expect(plan.approvedModules).not.toContain("identity.local-iam/runtime");
    expect(plan.approvedModules).not.toContain("identity.siop/runtime");
  });

  it("withdraws git backup, and never statically linked core", () => {
    const plan = planUnder(orgPolicy(["backup.git-remote", "vault.passwords"]));
    expect(plan.capabilities["backup.git-remote"]?.approved).toBe(false);
    expect(plan.capabilities["vault.passwords"]?.approved).toBe(true);
  });
});

describe("a version-1 preset's refusals are not a withdrawal", () => {
  // Main-era Personal projected every optional id it did not offer into
  // `prohibited`, git backup and browser-local IAM among them.
  const legacy = orgPolicy(["backup.git-remote", "identity.local-iam"], {
    id: "personal",
    version: 1,
  });

  it("read as written, it would take git backup away", () => {
    expect(planUnder(legacy).capabilities["backup.git-remote"]?.approved).toBe(
      false,
    );
  });

  it("read as the store reads it, git backup runs and the IAM refusal stands", () => {
    const plan = planUnder(withoutPresetResidue(legacy));
    expect(plan.capabilities["backup.git-remote"]?.approved).toBe(true);
    // IAM is optional again, so a version-1 prohibition of it is kept.
    expect(plan.capabilities["identity.local-iam"]?.approved).toBe(false);
  });

  it("a hand-written policy still withdraws them", () => {
    const written = orgPolicy(["backup.git-remote"], null);
    const plan = planUnder(withoutPresetResidue(written));
    expect(plan.capabilities["backup.git-remote"]?.approved).toBe(false);
  });
});

// Verify the preset-to-plan contract with the same selective distribution.
const INDEX = new Map(CAPABILITY_CATALOG.capabilities.map((d) => [d.id, d]));

function closureOf(roots: Iterable<CapabilityId>): Set<CapabilityId> {
  const seen = new Set<CapabilityId>();
  const stack = [...roots];
  for (let id = stack.pop(); id !== undefined; id = stack.pop()) {
    if (seen.has(id)) continue;
    seen.add(id);
    const d = INDEX.get(id);
    if (d === undefined) continue;
    stack.push(...d.dependencies, ...d.alternatives.flatMap((a) => a.oneOf));
  }
  return seen;
}

function optional(ids: readonly CapabilityId[]): CapabilityId[] {
  return ids.filter((id) => INDEX.get(id)?.tier === "optional");
}

describe.each(PRESETS)("preset $id → plan", (preset) => {
  const policy = presetToInstancePolicy(preset, "pact-instance", "pact-r1");
  const draft = applyPreset(
    { ...EMPTY_DRAFT, road: "customize" },
    preset,
    null,
  );
  const { before, plan } = catalogPlans({
    instancePolicy: policy,
    provenance: "same-origin-deployment",
    installation: fixtureSelection({
      instanceId: policy.instanceId,
      basePolicyRevision: policy.revision,
      acceptedRequired: draft.acceptedRequired,
      selectedOptional: draft.roots,
      chosenAlternatives: draft.alternatives,
    }),
  });
  it("approves nothing optional before consent", () => {
    expect(optional(before.approvedCapabilities)).toEqual([]);
  });

  it("with consent, approves every pre-selected root with no conflict", () => {
    expect(plan.conflicts).toEqual([]);
    for (const id of preset.defaultSelected) {
      expect(plan.capabilities[id]?.reasons, id).toEqual([]);
      expect(plan.approvedCapabilities).toContain(id);
    }
  });

  it("approves nothing the preset refuses or no one asked for", () => {
    const wanted = closureOf([...preset.required, ...preset.defaultSelected]);
    for (const id of optional(plan.approvedCapabilities)) {
      expect(wanted.has(id), `${id} approved unwanted`).toBe(true);
      expect(policy.capabilities.prohibited).not.toContain(id);
    }
  });
});

// Check which capabilities can start after boot in an existing document.
const OPTIONAL = CAPABILITY_CATALOG.capabilities
  .filter((d) => d.tier === "optional")
  .map((d) => d.id);

function midSession(approvedAtLoad: readonly string[]) {
  return catalogPlans(
    {
      installation: fixtureSelection({
        instanceId: "personal-local",
        acceptedRequired: [],
        selectedOptional: OPTIONAL,
      }),
      facts: {
        ...FIXTURE_FACTS,
        cleanRealm: false,
        evaluatedModuleIds: ["vault.passwords/runtime"],
        approvedAtLoad,
      },
    },
    "2026-09-27T00:00:00.000Z",
  ).plan;
}

function waiting(approvedAtLoad: readonly string[]): string[] {
  const plan = midSession(approvedAtLoad);
  return Object.values(plan.capabilities)
    .filter((s) => s.reasons.includes("RELOAD_REQUIRED"))
    .map((s) => s.id);
}

describe("RELOAD_REQUIRED over the real catalog", () => {
  it("an optional capability enabled after boot, WebMCP included, starts in place", () => {
    const plan = midSession([]);
    expect(plan.capabilities["agents.webmcp"]?.approved).toBe(true);
    expect(plan.capabilities["agents.webmcp"]?.reasons).toEqual([]);
    // Silent sign-in is the one optional capability that waits for a document.
    expect(waiting([]).filter((id) => id !== "identity.ambient-sso")).toEqual(
      [],
    );
  });

  it("silent sign-in waits only when the document did not approve it at load", () => {
    expect(waiting([])).toEqual(["identity.ambient-sso"]);
    expect(waiting(["identity.ambient-sso"])).toEqual([]);
  });
});
