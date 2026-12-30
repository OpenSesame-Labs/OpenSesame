import { describe, expect, it } from "vitest";
import { createIndependentCompartmentKey } from "../crypto/slots.js";
import {
  assertNoProtectedLeak,
  buildTopology,
  createKeyedCompartment,
  mintPresentationSession,
  openPresentation,
  projectScopedView,
  requireIndependentPresentation,
  tryOpenWithForeignKey,
  updateDecoyContents,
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

describe("COMPARTMENT-UX-A independent keys", () => {
  it("creates restricted and decoy compartments that open only with their keys", async () => {
    const restricted = await createKeyedCompartment({
      compartmentRef: "comp-restricted",
      kind: "restricted",
      label: "Everyday",
      keyEpoch: 1,
      items: [
        {
          id: "r1",
          title: "Coffee shop wifi",
          folder: "travel",
          secret: "guest",
          hasTotp: false,
        },
      ],
    });
    const decoy = await createKeyedCompartment({
      compartmentRef: "comp-decoy",
      kind: "decoy",
      label: "Decoy",
      keyEpoch: 1,
      items: [
        {
          id: "d1",
          title: "Newsletter login",
          folder: "mail",
          secret: "harmless",
          hasTotp: true,
          preview: "user@example.com",
          history: ["opened yesterday"],
          connectorRef: "safe-rss",
        },
      ],
    });

    const topology = buildTopology("vault-1", [restricted, decoy]);
    expect(() =>
      requireIndependentPresentation(topology, [
        "comp-restricted",
        "comp-decoy",
      ]),
    ).not.toThrow();

    const session = await decoySessionFor(decoy, "sess-decoy");
    const opened = await openPresentation(session, decoy, {
      expectKind: "decoy",
    });
    expect(opened.kind).toBe("opened");
    if (opened.kind === "opened") {
      expect(opened.plaintext.items[0]?.title).toBe("Newsletter login");
    }

    // Vault-root / foreign key cannot open decoy ciphertext
    const foreign = createIndependentCompartmentKey();
    expect(await tryOpenWithForeignKey(foreign, decoy)).toBeNull();
    expect(await tryOpenWithForeignKey(restricted.rawKey, decoy)).toBeNull();

    const maintained = await updateDecoyContents({
      published: decoy,
      rawKey: decoy.rawKey,
      items: [
        { id: "d2", title: "Updated decoy note", folder: "mail", secret: "x" },
      ],
    });
    const again = await openPresentation(session, maintained, {
      expectKind: "decoy",
    });
    expect(again.kind).toBe("opened");
    if (again.kind === "opened") {
      expect(again.plaintext.items.map((i) => i.id)).toEqual(["d2"]);
    }
  });
});

describe("COMPARTMENT-UX-E missing/corrupt decoy", () => {
  it("yields locked presentation and never falls back to foreign vault material", async () => {
    const decoy = await createKeyedCompartment({
      compartmentRef: "comp-decoy",
      kind: "decoy",
      label: "Decoy",
      keyEpoch: 1,
      items: [{ id: "d1", title: "Harmless", secret: "x" }],
    });
    const protectedVault = await createKeyedCompartment({
      compartmentRef: "comp-real",
      kind: "restricted",
      label: "Real",
      keyEpoch: 1,
      items: [
        { id: "secret", title: "PRODUCTION SECRET", secret: "classified" },
      ],
    });

    const session = await decoySessionFor(decoy, "s");

    const missing = await openPresentation(session, null, {
      expectKind: "decoy",
    });
    expect(missing.kind).toBe("locked");
    if (missing.kind === "locked") {
      expect(missing.reason).toBe("missing_decoy");
      expect(missing.session.presentation).toBe("locked");
    }
    const missingView = projectScopedView(missing);
    expect(missingView.items).toEqual([]);
    assertNoProtectedLeak(missingView, ["PRODUCTION SECRET"]);

    const corrupt = {
      ...decoy,
      sealed: {
        ...decoy.sealed,
        ctB64: btoa("not-valid-ciphertext!!!!!"),
      },
    };
    const bad = await openPresentation(session, corrupt, {
      expectKind: "decoy",
    });
    expect(bad.kind).toBe("locked");
    if (bad.kind === "locked") expect(bad.reason).toBe("corrupt_decoy");

    // Even with real vault published nearby, locked outcome must not open it
    const realAttempt = await openPresentation(
      { ...session, presentation: "locked" },
      protectedVault,
    );
    expect(realAttempt.kind).toBe("locked");
    expect(
      await tryOpenWithForeignKey(decoy.rawKey, protectedVault),
    ).toBeNull();
  });
});
