/**
 * Properties carried forward from #470's resolver suites (order
 * independence over random shuffles, "nothing loads that was not wanted",
 * "changed input ⇒ different digest"), stated against today's resolver.
 *
 * fast-check seed: see `__tests__/scenarios.ts`.
 */
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  NOW,
  SEED,
  type Scenario,
  idSubset,
  inputOf,
  scenarioArb,
  subset,
  tighten,
} from "./__tests__/scenarios.js";
import { buildConsentReceipt } from "./consent.js";
import {
  FIXTURE_CATALOG,
  FIXTURE_POLICIES,
  fixtureResolveInput,
  fixtureSelection,
} from "./fixtures.js";
import { explainCapability, resolveComposition } from "./resolve.js";
import type { ResolveInput } from "./resolve-input.js";
import type { CapabilityId } from "./types.js";

/** A deterministic permutation of `items`, driven by `seed` (Fisher–Yates). */
function shuffled<T>(items: readonly T[], seed: number): T[] {
  const out = [...items];
  let state = seed >>> 0 || 1;
  for (let i = out.length - 1; i > 0; i--) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const j = state % (i + 1);
    const a = out[i];
    const b = out[j];
    if (a === undefined || b === undefined) continue;
    out[i] = b;
    out[j] = a;
  }
  return out;
}

/** Every list the resolver reads, with stable offsets for `seed`. */
function permuted(
  input: ResolveInput,
  p: <T>(items: readonly T[], offset: number) => T[],
): ResolveInput {
  const policy = input.instancePolicy;
  const installation = input.installation;
  return {
    ...input,
    catalog: {
      ...input.catalog,
      capabilities: p(input.catalog.capabilities, 1),
    },
    distribution: {
      ...input.distribution,
      capabilityIds: p(input.distribution.capabilityIds, 2),
      moduleIds: p(input.distribution.moduleIds, 3),
      workerVariants: p(input.distribution.workerVariants, 4),
    },
    instancePolicy:
      policy === null
        ? null
        : {
            ...policy,
            capabilities: {
              ...policy.capabilities,
              required: p(policy.capabilities.required, 5),
              optional: p(policy.capabilities.optional, 6),
              prohibited: p(policy.capabilities.prohibited, 7),
            },
          },
    workspace:
      input.workspace === null
        ? null
        : {
            ...input.workspace,
            allow:
              input.workspace.allow === null
                ? null
                : p(input.workspace.allow, 8),
            prohibited: p(input.workspace.prohibited, 9),
          },
    vault:
      input.vault === null
        ? null
        : { ...input.vault, disabled: p(input.vault.disabled, 10) },
    installation:
      installation === null
        ? null
        : {
            ...installation,
            acceptedRequired: p(installation.acceptedRequired, 11),
            selectedOptional: p(installation.selectedOptional, 12),
          },
    receipt:
      input.receipt === null
        ? null
        : { ...input.receipt, roots: p(input.receipt.roots, 13) },
  };
}

/** The scenario resolved with consent to everything it offers. */
function consented(scenario: Scenario) {
  const bare = inputOf(scenario);
  const receipt = buildConsentReceipt(
    resolveComposition(bare),
    FIXTURE_CATALOG,
    NOW,
  );
  const input = { ...bare, receipt };
  return { input, plan: resolveComposition(input) };
}

const INDEX = new Map(FIXTURE_CATALOG.capabilities.map((d) => [d.id, d]));

/** What the named roots can reach through dependencies and alternatives. */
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

describe("order independence over random permutations (MODEL-07, #470)", () => {
  it("permuting every input list yields the identical plan", () => {
    fc.assert(
      fc.property(scenarioArb, fc.integer(), (scenario, seed) => {
        const { input, plan } = consented(scenario);
        expect(
          resolveComposition(
            permuted(input, (items, offset) => shuffled(items, seed + offset)),
          ),
        ).toEqual(plan);
      }),
      { numRuns: 200, seed: SEED },
    );
  });
});

describe("nothing is approved that no one wanted (#470's load oracle)", () => {
  it("approved optional ⊆ closure(selection) and never prohibited, denied or disabled", () => {
    fc.assert(
      fc.property(scenarioArb, (scenario) => {
        const { input, plan } = consented(scenario);
        const installation = input.installation;
        const wanted = closureOf([
          ...(installation?.acceptedRequired ?? []),
          ...(installation?.selectedOptional ?? []),
        ]);
        const refused = new Set<CapabilityId>([
          ...scenario.policy.capabilities.prohibited,
          ...(scenario.workspace?.prohibited ?? []),
          ...(scenario.vault?.disabled ?? []),
        ]);
        for (const id of plan.approvedCapabilities) {
          if (INDEX.get(id)?.tier !== "optional") continue;
          expect(wanted.has(id), `${id} approved unwanted`).toBe(true);
          expect(refused.has(id), `${id} approved though refused`).toBe(false);
        }
      }),
      { numRuns: 400, seed: SEED },
    );
  });
});

describe("the digest follows what the plan approves (#470)", () => {
  it("plans that approve different modules or report different conflicts have different digests", () => {
    fc.assert(
      fc.property(scenarioArb, scenarioArb, (s1, s2) => {
        const a = consented(s1).plan;
        const b = consented(s2).plan;
        const same =
          JSON.stringify(a.approvedModules) ===
            JSON.stringify(b.approvedModules) &&
          JSON.stringify(a.conflicts) === JSON.stringify(b.conflicts);
        if (!same) {
          expect(a.identity.planDigest).not.toBe(b.identity.planDigest);
        }
      }),
      { numRuns: 300, seed: SEED },
    );
  });
});

function reversed<T>(items: readonly T[]): T[] {
  return [...items].reverse();
}

describe("MODEL-07: determinism", () => {
  it("reordering every input list yields an identical plan digest and explanations", () => {
    const selection = fixtureSelection({
      selectedOptional: [
        "connectors.external",
        "sharing.household",
        "vault.passkey-records",
      ],
      chosenAlternatives: { transport: "sharing.drops" },
    });
    const forward = fixtureResolveInput({
      instancePolicy: FIXTURE_POLICIES.family,
      installation: selection,
      workspace: {
        schemaVersion: 1,
        kind: "WorkspaceCapabilityRestriction",
        instanceId: "fixture-family",
        vaultId: "tomb-1",
        revision: "w1",
        allow: [
          "connectors.external",
          "access.authority",
          "identity.federation",
          "sharing.household",
          "sharing.drops",
        ],
        prohibited: ["telemetry.external", "vault.passkey-records"],
      },
      vaultId: "tomb-1",
    });
    const first = resolveComposition(forward);
    const receipt = buildConsentReceipt(first, FIXTURE_CATALOG, NOW);
    const backward = permuted({ ...forward, receipt }, reversed);
    const a = resolveComposition({ ...forward, receipt });
    const b = resolveComposition(backward);
    expect(a.identity.planDigest).toBe(b.identity.planDigest);
    expect(a).toEqual(b);
    expect(a.approvedCapabilities.length).toBeGreaterThan(2);
    for (const id of Object.keys(a.capabilities)) {
      expect(explainCapability(a, id)).toEqual(explainCapability(b, id));
    }
  });
});

describe("MODEL-08: restrictions are monotone", () => {
  it("tightening a policy never grows approvedCapabilities, approvedModules or approvedOperations", () => {
    fc.assert(
      fc.property(scenarioArb, idSubset, idSubset, (scenario, drop, deny) => {
        const {
          plan: original,
          input: { receipt },
        } = consented(scenario);
        const after = resolveComposition({
          ...inputOf(tighten(scenario, drop, deny)),
          receipt,
        });
        expect(
          subset(after.approvedCapabilities, original.approvedCapabilities),
        ).toBe(true);
        expect(subset(after.approvedModules, original.approvedModules)).toBe(
          true,
        );
        expect(
          subset(after.approvedOperations, original.approvedOperations),
        ).toBe(true);
        expect(
          subset(after.approvedItemKinds, original.approvedItemKinds),
        ).toBe(true);
        expect(original.approvedCapabilities).toEqual(
          expect.arrayContaining(["settings.core", "vault.passwords"]),
        );
      }),
      { numRuns: 400, seed: SEED },
    );
  });

  it("the plan digest is a pure function of the input", () => {
    fc.assert(
      fc.property(scenarioArb, (scenario) => {
        const input = inputOf(scenario);
        expect(resolveComposition(input)).toEqual(resolveComposition(input));
      }),
      { numRuns: 100, seed: SEED },
    );
  });
});
