import { describe, expect, it } from "vitest";
import {
  familyInput,
  familyPlan,
  familyVault,
  localPlan,
  personal,
  resolveWithConsent,
  splitWorkerPlan,
} from "./__tests__/scenarios.js";
import { computeConsentDelta } from "./consent.js";
import {
  FIXTURE_CATALOG,
  FIXTURE_DISTRIBUTION,
  FIXTURE_FACTS,
  FIXTURE_POLICIES,
  fixtureResolveInput,
  fixtureSelection,
} from "./fixtures.js";
import { explainCapability, resolveComposition } from "./resolve.js";
import type { EffectivePlan } from "./types.js";

const CORE = ["settings.core", "vault.passwords"];
const ACCESS = "access.authority";
const CONNECTORS = "connectors.external";
const IDENTITY = "identity.federation";
const ROOTS = [CONNECTORS, IDENTITY];
const FAMILY = [ACCESS, ...ROOTS, ...CORE];
const CORE_MODULES = ["settings.core/runtime", "vault.passwords/runtime"];

function optionalStates(plan: EffectivePlan) {
  return Object.values(plan.capabilities).filter((s) => s.tier === "optional");
}

const LOCAL = "sharing.local-transport";
const HOUSEHOLD = "sharing.household";
const DROPS = "sharing.drops";
const PASSKEYS = "vault.passkey-records";
const AI = "support.local-ai";
const DENIED = "ALTERNATIVE_NOT_ALLOWED";
const UNCHOSEN = "ALTERNATIVE_NOT_CHOSEN";

function expectAlternative(
  plan: EffectivePlan,
  subject: string,
  code = DENIED,
) {
  expect(plan.conflicts).toMatchObject([
    { code, capability: HOUSEHOLD, subject },
  ]);
  expect(plan.capabilities[HOUSEHOLD]?.approved).toBe(false);
}

describe("resolveComposition", () => {
  it("MODEL-01: no selection and no policy approves only core; every optional is off", () => {
    const plan = resolveComposition(fixtureResolveInput());
    expect(plan.approvedCapabilities).toEqual(CORE);
    expect(plan.approvedModules).toEqual(CORE_MODULES);
    expect(plan.approvedOperations).toEqual([
      "pages.items.edit",
      "pages.items.list",
      "pages.settings.prefs.edit",
    ]);
    expect(plan.approvedItemKinds).toEqual(["login", "note"]);
    expect(plan.requiredWorkerVariant).toBeNull();
    expect(plan.conflicts).toEqual([]);
    expect(plan.consent).toEqual({
      addedRoots: [],
      removedRoots: [],
      changedExposure: [],
      addedDependencies: [],
      requiredNotAccepted: [],
    });
    expect(Object.keys(plan.capabilities)).toEqual(
      FIXTURE_CATALOG.capabilities.map((d) => d.id).sort(),
    );
    for (const state of optionalStates(plan)) {
      expect(state.approved).toBe(false);
      expect(state.selected).toBe(false);
      expect(state.reasons).toContain("NOT_SELECTED");
    }
    for (const id of CORE)
      expect(plan.capabilities[id]?.reasons).toEqual(["CORE"]);
    expect(plan.network).toEqual({
      externalServices: "allow",
      allowedServiceOrigins: [],
    });
    expect(plan.identity.instanceId).toBe("personal-local");
  });

  it("approves a selected root and its dependency chain once consent covers them", () => {
    const { plan, receipt } = resolveWithConsent(familyInput());
    expect(plan.approvedCapabilities).toEqual(FAMILY);
    const { [ACCESS]: dependency, [IDENTITY]: root } = plan.capabilities;
    expect(dependency?.dependencyOf).toEqual([CONNECTORS]);
    expect(dependency?.selected).toBe(false);
    expect(root).toMatchObject({ required: true, selected: true });
    expect(receipt.roots).toEqual(ROOTS);
    expect(Object.keys(receipt.exposure).sort()).toEqual([ACCESS, ...ROOTS]);
    expect(plan.consent.addedRoots).toEqual([]);
    expect(explainCapability(plan, IDENTITY).via).toEqual([]);
    expect(explainCapability(plan, ACCESS).via).toEqual([CONNECTORS]);
    expect(plan.identity.planDigest).toMatch(/^sha256:[0-9a-f]{64}$/);
  });

  it("without a receipt the closure is CONSENT_REQUIRED and listed in the delta", () => {
    const plan = resolveComposition(familyInput());
    expect(plan.approvedCapabilities).toEqual(CORE);
    for (const id of [ACCESS, CONNECTORS])
      expect(plan.capabilities[id]?.reasons).toEqual(["CONSENT_REQUIRED"]);
    expect(plan.consent.addedRoots).toEqual(ROOTS);
    expect(plan.consent.addedDependencies).toEqual([ACCESS]);
  });

  it("MODEL-04: a selected root whose dependency is prohibited conflicts; neither is approved and no module ships", () => {
    const policy = {
      ...FIXTURE_POLICIES.family,
      capabilities: {
        default: "deny" as const,
        required: [IDENTITY],
        optional: [CONNECTORS, PASSKEYS],
        prohibited: [ACCESS, "telemetry.external"],
      },
    };
    const plan = familyPlan({ instancePolicy: policy });
    expect(plan.conflicts).toEqual([
      {
        code: "DEPENDENCY_PROHIBITED",
        capability: CONNECTORS,
        subject: ACCESS,
        message: expect.stringContaining("PROHIBITED_BY_INSTANCE"),
      },
    ]);
    for (const [id, reason] of [
      [CONNECTORS, "DEPENDENCY_CONFLICT"],
      [ACCESS, "PROHIBITED_BY_INSTANCE"],
    ] as const) {
      expect(plan.capabilities[id]).toMatchObject({
        approved: false,
        reasons: [reason],
      });
      expect(plan.approvedModules).not.toContain(`${id}/runtime`);
    }
    expect(plan.capabilities[ACCESS]?.dependencyOf).toEqual([CONNECTORS]);
    expect(plan.approvedCapabilities).toEqual([IDENTITY, ...CORE]);
    expect(explainCapability(plan, ACCESS).conflicts).toHaveLength(1);
  });

  it("MODEL-05: when the chosen local alternative is unavailable the remote one is never substituted", () => {
    const capabilityIds = FIXTURE_DISTRIBUTION.capabilityIds.filter(
      (id) => id !== LOCAL,
    );
    const distribution = { ...FIXTURE_DISTRIBUTION, capabilityIds };
    function choice(transport?: string) {
      return {
        ...personal(HOUSEHOLD),
        chosenAlternatives: transport ? { transport } : {},
      };
    }
    const plan = localPlan(choice(LOCAL), { distribution });
    expectAlternative(plan, LOCAL);
    expect(plan.capabilities[DROPS]).toMatchObject({
      approved: false,
      dependencyOf: [],
      reasons: ["NOT_SELECTED"],
    });
    expect(plan.approvedCapabilities).toEqual(CORE);

    function preview(transport?: string) {
      return resolveComposition(
        fixtureResolveInput({ installation: choice(transport) }),
      );
    }
    const unchosen = preview();
    expectAlternative(unchosen, "transport", UNCHOSEN);
    expect(unchosen.capabilities[HOUSEHOLD]?.reasons).toEqual([
      "DEPENDENCY_CONFLICT",
      UNCHOSEN,
    ]);
    expect(unchosen.capabilities[DROPS]?.approved).toBe(false);
    expect(preview("telemetry.external").conflicts[0]?.code).toBe(DENIED);
  });

  it("MODEL-09: an unsupported environment yields UNSUPPORTED_RUNTIME and no approval", () => {
    const installation = personal(AI);
    expect(localPlan(installation).capabilities[AI]).toMatchObject({
      runtimeSupported: false,
      reasons: ["UNSUPPORTED_RUNTIME"],
      approved: false,
    });
    const facts = {
      ...FIXTURE_FACTS,
      environments: [...FIXTURE_FACTS.environments, "shared-worker" as const],
    };
    const hosted = localPlan(installation, { facts });
    expect(hosted.capabilities[AI]?.approved).toBe(true);
  });

  it("MODEL-10: a declined required root refuses the join and widens nothing", () => {
    const selection = fixtureSelection({
      acceptedRequired: [],
      selectedOptional: [PASSKEYS, CONNECTORS],
    });
    const plan = familyPlan({ installation: selection });
    expect(plan.consent.requiredNotAccepted).toEqual([IDENTITY]);
    expect(plan.consent.addedRoots).toEqual([]);
    expect(plan.approvedCapabilities).toEqual(CORE);
    for (const id of [IDENTITY, PASSKEYS]) {
      const state = plan.capabilities[id];
      expect(state?.reasons).toContain("REQUIRED_NOT_ACCEPTED");
      expect(state?.approved).toBe(false);
    }
    expect(plan.approvedModules).toEqual(
      resolveComposition(fixtureResolveInput()).approvedModules,
    );
  });

  it("a policy that still requires a now-core capability owes nothing for it", () => {
    const policy = FIXTURE_POLICIES.family;
    const required = [...policy.capabilities.required, "vault.passwords"];
    const capabilities = { ...policy.capabilities, required };
    const plan = familyPlan({
      instancePolicy: { ...policy, capabilities },
      installation: fixtureSelection({ acceptedRequired: [IDENTITY] }),
    });
    expect(plan.consent.requiredNotAccepted).toEqual([]);
    expect(plan.capabilities["vault.passwords"]?.approved).toBe(true);
  });

  it("policyValid:false yields a core-only plan with POLICY_UNVERIFIED on every optional capability", () => {
    const plan = familyPlan({
      policyValid: false,
      provenance: "invitation-unverified",
    });
    expect(plan.approvedCapabilities).toEqual(CORE);
    expect(plan.policyValid).toBe(false);
    for (const state of optionalStates(plan)) {
      expect(state.reasons).toContain("POLICY_UNVERIFIED");
      expect(state.permitted).toBe(false);
    }
    expect(plan.network.externalServices).toBe("deny");
    expect(plan.consent.requiredNotAccepted).toEqual([]);
  });

  it("personal-local ceiling is every distributed optional capability with an allow network", () => {
    const plan = localPlan(personal("telemetry.external", PASSKEYS));
    expect(plan.approvedCapabilities).toEqual([
      "settings.core",
      "telemetry.external",
      PASSKEYS,
      "vault.passwords",
    ]);
    expect(plan.approvedItemKinds).toEqual(["login", "note", "passkey"]);
    for (const state of optionalStates(plan))
      expect(state.permitted).toBe(state.distributed);
  });

  it("NETWORK_POLICY_DENIES blocks automatic external egress under a deny network", () => {
    const instancePolicy = {
      ...FIXTURE_POLICIES.family,
      network: { externalServices: "deny" as const, allowedServiceOrigins: [] },
    };
    const installation = fixtureSelection({
      selectedOptional: [HOUSEHOLD, DROPS],
      chosenAlternatives: { transport: DROPS },
    });
    const plan = familyPlan({ instancePolicy, installation });
    expect(plan.capabilities[DROPS]?.reasons).toEqual([
      "NETWORK_POLICY_DENIES",
    ]);
    expectAlternative(plan, DROPS);
    expect(plan.capabilities[IDENTITY]?.approved).toBe(true);
  });
});

describe("runtime facts and scopes", () => {
  function vaultPlan(vaultId: string) {
    const vault = familyVault([ACCESS], vaultId);
    return familyPlan({ vaultId: "tomb-1", vault });
  }

  it("a vault disable narrows the installation and never widens it", () => {
    const plan = vaultPlan("tomb-1");
    expect(plan.capabilities[ACCESS]?.reasons).toEqual(["DISABLED_IN_VAULT"]);
    expect(plan.conflicts[0]?.code).toBe("DEPENDENCY_NOT_PERMITTED");
    expect(plan.approvedCapabilities).toEqual([IDENTITY, ...CORE]);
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
    const input = familyInput({ installationId: "someone-else" });
    const plan = resolveComposition(input);
    const state = plan.capabilities[CONNECTORS];
    expect(plan.approvedCapabilities).toEqual(CORE);
    expect(state?.selected).toBe(false);
    expect(state?.reasons).toContain("PROFILE_MISMATCH");
  });

  it("managed-invalid-revision: a selection accepted against a superseded policy revision approves nothing optional", () => {
    const revision = "family-r2";
    const instancePolicy = { ...FIXTURE_POLICIES.family, revision };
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
    const delta = computeConsentDelta(plan, FIXTURE_CATALOG, receipt);
    expect(delta).toEqual(plan.consent);
    const installation = fixtureSelection({ basePolicyRevision: revision });
    const refreshed = familyPlan({ instancePolicy, installation });
    expect(refreshed.approvedCapabilities).toEqual(FAMILY);
  });

  it("explainCapability fails closed for an unknown id", () => {
    const plan = resolveComposition(fixtureResolveInput());
    const explanation = explainCapability(plan, "never.declared");
    expect(explanation.state.approved).toBe(false);
    expect(explanation.state.reasons).toEqual(["NOT_DISTRIBUTED"]);
  });
});

describe("worker selection", () => {
  const PUSH = "notifications.web-push";
  const UNAVAILABLE = "WORKER_GRAPH_UNAVAILABLE";
  const pushSelection = () => fixtureSelection({ selectedOptional: [PUSH] });

  it("picks the single variant satisfying every approved constraint", () => {
    const plan = familyPlan({ installation: pushSelection() });
    expect(plan.requiredWorkerVariant).toBe("push");
    expect(plan.approvedModules).toContain("notifications.web-push/worker");
    expect(plan.capabilities[PUSH]?.approved).toBe(true);
  });

  it("WORKER_GRAPH_UNAVAILABLE: without a satisfying variant the capability is not approved", () => {
    const workerVariants = FIXTURE_DISTRIBUTION.workerVariants.filter(
      (v) => v.id !== "push",
    );
    const distribution = { ...FIXTURE_DISTRIBUTION, workerVariants };
    const installation = pushSelection();
    const plan = familyPlan({ installation, distribution });
    expect(plan.capabilities[PUSH]).toMatchObject({
      approved: false,
      reasons: [UNAVAILABLE],
    });
    expect(plan.conflicts).toMatchObject([
      { code: UNAVAILABLE, capability: PUSH, subject: "push" },
    ]);
    expect(plan.requiredWorkerVariant).toBeNull();
    const facts = { ...FIXTURE_FACTS, serviceWorkerAvailable: false };
    const noWorkers = familyPlan({ installation, facts });
    expect(noWorkers.capabilities[PUSH]?.approved).toBe(false);
  });

  it("WORKER_GRAPH_UNAVAILABLE: constraints no single variant serves together drop both capabilities", () => {
    const plan = splitWorkerPlan("a.push", "a.sync");
    expect(plan.approvedCapabilities).toEqual(CORE);
    expect(plan.requiredWorkerVariant).toBeNull();
    const codes = plan.conflicts.map((c) => c.code);
    expect(codes).toEqual([UNAVAILABLE, UNAVAILABLE]);
    expect(plan.capabilities["a.push"]?.reasons).toEqual([UNAVAILABLE]);
    const one = splitWorkerPlan("a.sync");
    expect(one.requiredWorkerVariant).toBe("sync");
  });
});
