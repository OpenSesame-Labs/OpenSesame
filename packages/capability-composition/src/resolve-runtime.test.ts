import { describe, expect, it } from "vitest";
import { buildCatalog } from "./catalog.js";
import { buildConsentReceipt, computeConsentDelta } from "./consent.js";
import {
  FIXTURE_CATALOG,
  FIXTURE_DISTRIBUTION,
  FIXTURE_FACTS,
  FIXTURE_INSTALLATION,
  FIXTURE_POLICIES,
  fixtureDescriptor,
  fixtureResolveInput,
  fixtureSelection,
} from "./fixtures.js";
import { explainCapability, resolveComposition } from "./resolve.js";
import type { ResolveInput } from "./resolve-input.js";
import type { EffectivePlan } from "./types.js";

const CORE = ["settings.core", "vault.passwords"];
const ACCESS = "access.authority";
const CONNECTORS = "connectors.external";
const IDENTITY = "identity.federation";
const ROOTS = [CONNECTORS, IDENTITY];
const FAMILY = [ACCESS, ...ROOTS, ...CORE];
const CORE_MODULES = ["settings.core/runtime", "vault.passwords/runtime"];
const PUSH = "notifications.web-push";
const UNAVAILABLE = "WORKER_GRAPH_UNAVAILABLE";

function optionalStates(plan: EffectivePlan) {
  return Object.values(plan.capabilities).filter((s) => s.tier === "optional");
}

/** Resolve once to learn the closure, sign it, resolve again with the receipt. */
function resolveWithConsent(input: ResolveInput) {
  const first = resolveComposition(input);
  const receipt = buildConsentReceipt(first, input.catalog, FIXTURE_FACTS.now);
  return { plan: resolveComposition({ ...input, receipt }), receipt };
}

const familyInput = (overrides: Partial<ResolveInput> = {}): ResolveInput =>
  fixtureResolveInput({
    instancePolicy: FIXTURE_POLICIES.family,
    provenance: "same-origin-deployment",
    installation: FIXTURE_INSTALLATION,
    ...overrides,
  });

function familyPlan(overrides: Partial<ResolveInput> = {}) {
  return resolveWithConsent(familyInput(overrides)).plan;
}

describe("runtime facts and scopes", () => {
  function vaultPlan(vaultId: string) {
    return familyPlan({
      vaultId: "tomb-1",
      vault: {
        schemaVersion: 1,
        kind: "VaultCapabilitySelection",
        instanceId: "fixture-family",
        installationId: "fixture-installation",
        vaultId,
        revision: "v1",
        disabled: [ACCESS],
      },
    });
  }

  it("a vault disable narrows the installation and never widens it", () => {
    const plan = vaultPlan("tomb-1");
    expect(plan.capabilities[ACCESS]?.reasons).toEqual(["DISABLED_IN_VAULT"]);
    expect(plan.conflicts[0]?.code).toBe("DEPENDENCY_NOT_PERMITTED");
    expect(plan.approvedCapabilities).toEqual(["identity.federation", ...CORE]);
  });

  it("a vault selection written for another tomb binds nothing of this one's", () => {
    // Ignoring a foreign restriction could widen the active session.
    const plan = vaultPlan("tomb-2");
    expect(plan.capabilities[IDENTITY]?.reasons).toContain("DISABLED_IN_VAULT");
    expect(plan.approvedCapabilities).toEqual(CORE);
  });

  it("RESTART_REQUIRED marks a no-longer-approved capability whose module was evaluated", () => {
    const facts = {
      ...FIXTURE_FACTS,
      cleanRealm: false,
      evaluatedModuleIds: ["telemetry.external/runtime"],
    };
    const plan = resolveComposition(fixtureResolveInput({ facts }));
    expect(plan.capabilities["telemetry.external"]).toMatchObject({
      restartRequired: true,
      reasons: ["NOT_SELECTED", "RESTART_REQUIRED"],
    });
  });

  it("a selection for another installation or instance is ignored with PROFILE_MISMATCH", () => {
    const plan = resolveComposition(
      familyInput({ installationId: "someone-else" }),
    );
    expect(plan.approvedCapabilities).toEqual(CORE);
    expect(plan.capabilities[CONNECTORS]?.selected).toBe(false);
    expect(plan.capabilities[CONNECTORS]?.reasons).toContain(
      "PROFILE_MISMATCH",
    );
  });

  it("managed-invalid-revision: a selection accepted against a superseded policy revision approves nothing optional", () => {
    const instancePolicy = {
      ...FIXTURE_POLICIES.family,
      revision: "family-r2",
    };
    const { plan: current, receipt } = resolveWithConsent(familyInput());
    expect(current.approvedCapabilities).toEqual(FAMILY);
    const plan = resolveComposition(familyInput({ instancePolicy, receipt }));
    expect(plan.approvedCapabilities).toEqual(CORE);
    expect(plan.approvedModules).toEqual(CORE_MODULES);
    expect(current.approvedCapabilities).toEqual(
      expect.arrayContaining([...plan.approvedCapabilities]),
    );
    for (const state of optionalStates(plan)) {
      expect(state).toMatchObject({ approved: false, permitted: false });
      expect(state.reasons).toContain("PROFILE_MISMATCH");
    }
    for (const id of ROOTS) expect(plan.capabilities[id]?.selected).toBe(true);
    expect(plan.consent.addedRoots).toEqual(ROOTS);
    expect(plan.consent.requiredNotAccepted).toEqual([IDENTITY]);
    expect(computeConsentDelta(plan, FIXTURE_CATALOG, receipt)).toEqual(
      plan.consent,
    );
    const installation = fixtureSelection({ basePolicyRevision: "family-r2" });
    const refreshed = familyPlan({ instancePolicy, installation });
    expect(refreshed.approvedCapabilities).toEqual(
      current.approvedCapabilities,
    );
  });

  it("explainCapability fails closed for an unknown id", () => {
    const plan = resolveComposition(fixtureResolveInput());
    const explanation = explainCapability(plan, "never.declared");
    expect(explanation.state.approved).toBe(false);
    expect(explanation.state.reasons).toEqual(["NOT_DISTRIBUTED"]);
  });
});

describe("worker selection", () => {
  function pushPlan(overrides: Partial<ResolveInput> = {}) {
    return familyPlan({
      installation: fixtureSelection({ selectedOptional: [PUSH] }),
      ...overrides,
    });
  }

  it("picks the single variant satisfying every approved constraint", () => {
    const plan = pushPlan();
    expect(plan.requiredWorkerVariant).toBe("push");
    expect(plan.approvedModules).toContain("notifications.web-push/worker");
    expect(plan.capabilities[PUSH]?.approved).toBe(true);
  });

  it("WORKER_GRAPH_UNAVAILABLE: without a satisfying variant the capability is not approved", () => {
    const workerVariants = FIXTURE_DISTRIBUTION.workerVariants.filter(
      (v) => v.id !== "push",
    );
    const plan = pushPlan({
      distribution: { ...FIXTURE_DISTRIBUTION, workerVariants },
    });
    expect(plan.capabilities[PUSH]).toMatchObject({
      approved: false,
      reasons: [UNAVAILABLE],
    });
    expect(plan.conflicts).toMatchObject([
      { code: UNAVAILABLE, capability: PUSH, subject: "push" },
    ]);
    expect(plan.requiredWorkerVariant).toBeNull();
    const facts = { ...FIXTURE_FACTS, serviceWorkerAvailable: false };
    expect(pushPlan({ facts }).capabilities[PUSH]?.approved).toBe(false);
  });

  it("WORKER_GRAPH_UNAVAILABLE: constraints no single variant serves together drop both capabilities", () => {
    const catalog = buildCatalog(
      FIXTURE_CATALOG.capabilities
        .filter((d) => d.tier === "core")
        .map(({ exposureDigest: _digest, ...d }) => d)
        .concat([
          fixtureDescriptor("a.push", { workerGraphConstraint: "push" }),
          fixtureDescriptor("a.sync", { workerGraphConstraint: "sync" }),
        ]),
      1,
    );
    const distribution = {
      ...FIXTURE_DISTRIBUTION,
      capabilityIds: catalog.capabilities.map((d) => d.id),
      moduleIds: catalog.capabilities.flatMap((d) => d.moduleIds),
      workerVariants: [
        { id: "push", scriptPath: "sw-push.js", satisfies: ["push"] },
        { id: "sync", scriptPath: "sw-sync.js", satisfies: ["sync"] },
      ],
    };
    function workerPlan(...selectedOptional: string[]) {
      const installation = fixtureSelection({
        instanceId: "personal-local",
        acceptedRequired: [],
        selectedOptional,
      });
      return resolveWithConsent(
        fixtureResolveInput({ catalog, distribution, installation }),
      ).plan;
    }
    const plan = workerPlan("a.push", "a.sync");
    expect(plan.approvedCapabilities).toEqual(CORE);
    expect(plan.requiredWorkerVariant).toBeNull();
    expect(plan.conflicts.map((c) => c.code)).toEqual([
      UNAVAILABLE,
      UNAVAILABLE,
    ]);
    expect(plan.capabilities["a.push"]?.reasons).toEqual([UNAVAILABLE]);
    const one = workerPlan("a.sync");
    expect(one.requiredWorkerVariant).toBe("sync");
  });
});
