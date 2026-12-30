import { describe, expect, it } from "vitest";
import {
  type CompartmentItem,
  accessibleProjection,
  approveSafeLowAuthorityConnection,
  assertNoProtectedLeak,
  attachmentPreviewAllowed,
  buildLimitedCarryPlan,
  createKeyedCompartment,
  decideConnectorAttach,
  itemPreview,
  materializeLimitedCarry,
  mintPresentationSession,
  openPresentation,
  passkeyActionAllowed,
  projectScopedView,
  restoreLimitedCarryOffline,
  totpActionAllowed,
} from "./index.js";

function decoySessionFor(
  decoy: Awaited<ReturnType<typeof createKeyedCompartment>>,
  contextId: string,
) {
  return mintPresentationSession({
    presentation: "decoy",
    profileId: "decoy",
    contextId,
    admittedKeys: [
      {
        compartmentRef: decoy.compartmentRef,
        keyEpoch: decoy.keyEpoch,
        rawKey: decoy.rawKey,
      },
    ],
  });
}

describe("COMPARTMENT-UX-B scoped surfaces", () => {
  it("scopes search, counts, history, folders, previews, TOTP/passkey, connectors", async () => {
    const decoy = await createKeyedCompartment({
      compartmentRef: "comp-decoy",
      kind: "decoy",
      label: "Decoy",
      keyEpoch: 2,
      items: [
        {
          id: "a",
          title: "Alpha bank",
          folder: "finance",
          hasTotp: true,
          hasPasskey: true,
          hasAttachment: true,
          preview: "••••1234",
          history: ["copied otp"],
          connectorRef: "prod-sync",
        },
        {
          id: "b",
          title: "Beta notes",
          folder: "notes",
          hasTotp: false,
          history: ["edited"],
          connectorRef: "safe-rss",
        },
      ],
    });
    const session = await decoySessionFor(decoy, "s1");
    const outcome = await openPresentation(session, decoy, {
      expectKind: "decoy",
    });
    const approvals = new Set(["safe-rss"]);
    const view = projectScopedView(outcome, { search: "beta" }, approvals);
    expect(view.items.map((i) => i.id)).toEqual(["b"]);
    expect(view.folders).toEqual(["notes"]);
    expect(view.history).toEqual(["edited"]);
    expect(view.counts.total).toBe(1);
    expect(view.connectors).toEqual(["safe-rss"]);

    const full = projectScopedView(outcome, {}, approvals);
    expect(itemPreview(full, "a")?.preview).toBe("••••1234");
    expect(totpActionAllowed(full, "a")).toBe(true);
    expect(passkeyActionAllowed(full, "a")).toBe(true);
    expect(attachmentPreviewAllowed(full, "a")).toBe(true);
    expect(totpActionAllowed(full, "b")).toBe(false);
  });
});

describe("COMPARTMENT-UX-C decoy connectors", () => {
  it("defaults decoy externals off and allows only explicit safe low-authority", () => {
    const production = {
      presentation: "decoy",
      connectionRef: "prod-sync",
      authorityClass: "production",
      changesProductionCredentials: false,
      approval: null,
    } as const;
    expect(decideConnectorAttach(production)).toEqual({
      ok: false,
      code: "decoy_externals_default_off",
    });
    const approved = (connectionRef: string) =>
      approveSafeLowAuthorityConnection({ connectionRef });
    expect(
      decideConnectorAttach({ ...production, approval: approved("prod-sync") }),
    ).toEqual({ ok: false, code: "production_authority_forbidden" });

    const safe = () =>
      ({
        presentation: "decoy",
        connectionRef: "safe-rss",
        authorityClass: "low",
        changesProductionCredentials: false,
        approval: approved("safe-rss"),
      }) as const;
    expect(
      decideConnectorAttach({ ...safe(), changesProductionCredentials: true }),
    ).toEqual({
      ok: false,
      code: "would_mutate_production_credentials",
    });
    expect(
      decideConnectorAttach({ ...safe(), forgeProductionSuccess: true }),
    ).toEqual({
      ok: false,
      code: "unsupported_forgery",
    });
    expect(decideConnectorAttach(safe())).toEqual({
      ok: true,
      connectionRef: "safe-rss",
    });
  });
});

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

    const decoySession = await decoySessionFor(decoy, "decoy-ctx");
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
