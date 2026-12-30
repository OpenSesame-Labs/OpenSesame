/**
 * COMPARTMENT-UX tests — independent-key compartments, scope, connectors,
 * limited-carry, locked fallback, leakage / offline journey (A–F).
 */

import { describe, expect, it } from "vitest";
import {
  type CompartmentItem,
  accessibleProjection,
  assertNoProtectedLeak,
  buildLimitedCarryPlan,
  createKeyedCompartment,
  decideConnectorAttach,
  materializeLimitedCarry,
  mintPresentationSession,
  openPresentation,
  projectScopedView,
  restoreLimitedCarryOffline,
} from "./index.js";

function carryPlan(
  sourceItems: readonly CompartmentItem[],
  itemId: string,
  restoreContextId: string,
) {
  return buildLimitedCarryPlan({
    sourceItems,
    itemIds: [itemId],
    carryCompartmentRef: "comp-carry",
    restoreContextId,
    removeFromSource: true,
  });
}

describe("COMPARTMENT-UX-F leakage + offline limited-carry", () => {
  it("blocks cross-compartment DOM/accessible leakage and completes offline carry", async () => {
    const protectedComp = await createKeyedCompartment({
      compartmentRef: "comp-real",
      kind: "restricted",
      label: "Real",
      keyEpoch: 1,
      items: [
        {
          id: "p1",
          title: "PROTECTED-TITLE-DO-NOT-LEAK",
          secret: "root",
          connectorRef: "prod-sync",
        },
      ],
    });
    const decoy = await createKeyedCompartment({
      compartmentRef: "comp-decoy",
      kind: "decoy",
      label: "Decoy",
      keyEpoch: 1,
      items: [{ id: "d1", title: "Public looking item", secret: "ok" }],
    });

    const decoySession = await mintPresentationSession({
      presentation: "decoy",
      profileId: "decoy",
      contextId: "decoy-ctx",
      admittedKeys: [
        {
          compartmentRef: decoy.compartmentRef,
          keyEpoch: decoy.keyEpoch,
          rawKey: decoy.rawKey,
        },
      ],
    });
    const outcome = await openPresentation(decoySession, decoy, {
      expectKind: "decoy",
    });
    const view = projectScopedView(outcome, { search: "PROTECTED" });
    expect(view.items).toEqual([]);
    assertNoProtectedLeak(view, ["PROTECTED-TITLE-DO-NOT-LEAK"]);
    const tree = accessibleProjection(view);
    expect(tree.textNodes.join(" ")).not.toContain(
      "PROTECTED-TITLE-DO-NOT-LEAK",
    );

    // Project-switch: session only admits decoy — cannot open protected
    const switchAttempt = await openPresentation(decoySession, protectedComp);
    expect(switchAttempt.kind).toBe("locked");

    // Real connector contamination refused
    const contaminated = decideConnectorAttach({
      presentation: "decoy",
      connectionRef: "prod-sync",
      authorityClass: "production",
      changesProductionCredentials: false,
      approval: null,
    });
    expect(contaminated.ok).toBe(false);

    // Offline limited-carry journey (no network)
    const sourceItems = [
      { id: "c1", title: "Carry me", secret: "token" },
      { id: "c2", title: "Leave behind", secret: "no" },
    ];
    const bundle = await materializeLimitedCarry({
      plan: carryPlan(
        sourceItems.map((item) => ({ ...item })),
        "c1",
        "offline-restore",
      ),
      sourceItems,
      keyEpoch: 9,
    });
    const restored = await restoreLimitedCarryOffline({
      bundle,
      activeContextId: "offline-active",
      restoreContextId: "offline-restore",
    });
    expect(restored.ok).toBe(true);
    if (restored.ok) {
      expect(restored.view.items.map((i) => i.id)).toEqual(["c1"]);
      assertNoProtectedLeak(restored.view, [
        "Leave behind",
        "PROTECTED-TITLE-DO-NOT-LEAK",
      ]);
    }
  });
});

describe("COMPARTMENT-UX-D limited-carry", () => {
  it("materializes an independent carry compartment and restores in a separate context", async () => {
    const source = [
      { id: "1", title: "Transit card", folder: "travel", secret: "ok" },
      { id: "2", title: "Root vault entry", folder: "secrets", secret: "NO" },
    ];
    const plan = carryPlan(source, "1", "restore-ctx");
    expect(plan.exposurePreview.historicalCopyDisclosure).toBe(true);
    expect(plan.exposurePreview.carriedTitles).toEqual(["Transit card"]);

    const bundle = await materializeLimitedCarry({
      plan,
      sourceItems: source,
      keyEpoch: 3,
    });
    expect(bundle.sourceRemaining.map((i) => i.id)).toEqual(["2"]);
    expect(bundle.published.independentRoot).toBe(true);

    const same = await restoreLimitedCarryOffline({
      bundle,
      activeContextId: "restore-ctx",
      restoreContextId: "restore-ctx",
    });
    expect(same).toEqual({ ok: false, code: "same_context" });

    const restored = await restoreLimitedCarryOffline({
      bundle,
      activeContextId: "active-duress",
      restoreContextId: "restore-ctx",
    });
    expect(restored.ok).toBe(true);
    if (restored.ok) {
      expect(restored.view.items.map((i) => i.title)).toEqual(["Transit card"]);
      expect(restored.view.locked).toBe(false);
    }
  });
});
