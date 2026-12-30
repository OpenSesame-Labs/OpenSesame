/**
 * COMPARTMENT-UX tests — independent-key compartments, scope, connectors,
 * limited-carry, locked fallback, leakage / offline journey (A–F).
 */

import { describe, expect, it } from "vitest";
import {
  approveSafeLowAuthorityConnection,
  attachmentPreviewAllowed,
  createKeyedCompartment,
  decideConnectorAttach,
  itemPreview,
  mintPresentationSession,
  openPresentation,
  passkeyActionAllowed,
  projectScopedView,
  totpActionAllowed,
} from "./index.js";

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
    const session = await mintPresentationSession({
      presentation: "decoy",
      profileId: "decoy",
      contextId: "s1",
      admittedKeys: [
        {
          compartmentRef: decoy.compartmentRef,
          keyEpoch: decoy.keyEpoch,
          rawKey: decoy.rawKey,
        },
      ],
    });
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
