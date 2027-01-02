import { describe, expect, it } from "vitest";
import { planWith } from "./__tests__/plan-with.js";
import { CAPABILITY_CATALOG, optionalCapabilityIds } from "./catalog.js";
import { PASSWORD_RESET_MAIL_PURPOSE } from "./catalog-optional-services.js";
import {
  NEEDS_IDENTITY_API,
  NO_SURFACE,
  featureById,
  featureOf,
  featureState,
  isSwitchable,
  shown,
  switchFeature,
} from "./features.js";

describe("featureState", () => {
  it("is on when any capability behind it runs, complete when all do", () => {
    const ai = featureById("ai");
    const partial = featureState(ai, planWith(["agents.webmcp"]));
    expect(partial.on).toBe(true);
    expect(partial.complete).toBe(false);
    expect(featureState(ai, planWith([])).on).toBe(false);
    expect(featureState(ai, planWith(ai.capabilities)).complete).toBe(true);
  });

  it("offers nothing a plan does not distribute or permit", () => {
    const plan = planWith(
      [],
      new Map([["wallet.spending", { permitted: false }]]),
    );
    expect(featureState(featureById("payments"), plan).available).toEqual([]);
  });
});

describe("capabilities with no Pages code behind them", () => {
  it("are optional, stay in FEATURES for a policy to name, and give no section a switch", () => {
    const optional = new Set(optionalCapabilityIds());
    for (const id of NO_SURFACE) {
      expect(optional.has(id), id).toBe(true);
      const feature = featureOf(id);
      if (feature === null) throw new Error(`${id} is not in FEATURES`);
      expect(shown(feature).capabilities).not.toContain(id);
    }
    expect(isSwitchable(featureById("telemetry"))).toBe(false);
    expect(isSwitchable(featureById("certificates"))).toBe(false);
    // Live sessions, Trusted contacts and org-vault relay keep Sharing
    // switchable. Household sharing does not (NO_SURFACE until a plan names it).
    expect(isSwitchable(featureById("sharing"))).toBe(true);
    expect(shown(featureById("sharing")).capabilities).toEqual([
      "sharing.live",
      "sharing.trusted-contacts",
      "sharing.relay",
    ]);
  });

  it("hides household sharing until a plan approves it, then keeps the switch that turns it off", () => {
    const sharing = featureById("sharing");
    const approved = planWith(["sharing.household"]);
    expect(shown(sharing, approved).capabilities).toEqual([
      "sharing.live",
      "sharing.household",
      "sharing.trusted-contacts",
      "sharing.relay",
    ]);
    expect(isSwitchable(sharing, approved)).toBe(true);
    // The section switch Settings draws is the shown feature, so turning
    // Sharing on does not select a capability with nothing behind it.
    expect(
      switchFeature(
        { roots: [], alternatives: {} },
        shown(sharing),
        true,
        planWith([]),
        CAPABILITY_CATALOG,
      ).roots,
    ).toEqual(["sharing.live", "sharing.trusted-contacts", "sharing.relay"]);
  });

  it("leave a section's other capabilities alone", () => {
    expect(shown(featureById("identity")).capabilities).toEqual(
      featureById("identity").capabilities,
    );
  });

  it("keep their one switch while a plan approves them, so what runs on them is never stranded", () => {
    const plan = planWith(["enterprise.ca-administration"]);
    const certificates = featureById("certificates");
    expect(shown(certificates, plan).capabilities).toEqual([
      "enterprise.ca-administration",
    ]);
    expect(isSwitchable(certificates, plan)).toBe(true);
    // Switched off, it is absent again.
    expect(isSwitchable(certificates, planWith([]))).toBe(false);
    expect(isSwitchable(certificates, null)).toBe(false);
  });
});

describe("capabilities whose only road is an Identity API's (ADR 0162)", () => {
  const notifications = featureById("notifications");
  const NONE = { identityApi: false };
  const NAMED = { identityApi: true };

  it("are optional, and are exactly Web Push and Notification routing", () => {
    const optional = new Set(optionalCapabilityIds());
    expect([...NEEDS_IDENTITY_API].sort()).toEqual([
      "notifications.routing",
      "notifications.web-push",
    ]);
    for (const id of NEEDS_IDENTITY_API)
      expect(optional.has(id), id).toBe(true);
  });

  it("are left out of their section with no Identity API named, and the section has no switch", () => {
    expect(shown(notifications, null, NONE).capabilities).toEqual([]);
    expect(isSwitchable(notifications, null, NONE)).toBe(false);
  });

  it("are drawn when one is named, and by default, which withholds nothing", () => {
    expect(shown(notifications, null, NAMED).capabilities).toEqual(
      notifications.capabilities,
    );
    expect(shown(notifications).capabilities).toEqual(
      notifications.capabilities,
    );
    expect(isSwitchable(notifications, null, NAMED)).toBe(true);
  });

  it("keep their switch while the plan approves them, so nothing is stranded", () => {
    const plan = planWith(["notifications.web-push"]);
    expect(shown(notifications, plan, NONE).capabilities).toEqual([
      "notifications.web-push",
    ]);
    expect(isSwitchable(notifications, plan, NONE)).toBe(true);
  });

  it("leave every other section alone, and Local notifications its one switch", () => {
    expect(shown(featureById("identity"), null, NONE).capabilities).toEqual(
      featureById("identity").capabilities,
    );
    expect(isSwitchable(featureById("local-notifications"), null, NONE)).toBe(
      true,
    );
  });
});

const resetId = "ai.password-reset";
const itemTypesId = "vault.derived-records";
function descriptor(id: string) {
  const found = CAPABILITY_CATALOG.capabilities.find(
    (entry) => entry.id === id,
  );
  if (!found) throw new Error(`no descriptor for ${id}`);
  return found;
}

describe("the Password reset capability", () => {
  const reset = descriptor(resetId);
  const itemTypes = descriptor(itemTypesId);
  it("is optional and has a section of its own that nothing else shares", () => {
    expect(reset.tier).toBe("optional");
    const section = featureById("password-reset");
    expect(section.capabilities).toEqual([resetId]);
    expect(featureOf(resetId)?.id).toBe("password-reset");
  });

  it("depends on the item types a login and its password are made of", () => {
    expect(reset.dependencies).toEqual([itemTypesId]);
    const kinds = itemTypes.itemKinds;
    expect(kinds).toContain("account");
    expect(kinds).toContain("password");
    expect(itemTypes.tier).toBe("optional");
  });

  it("declares one automatic request, to the mail server a person named", () => {
    expect(reset.egress).toEqual([
      {
        class: "external-service",
        purpose: PASSWORD_RESET_MAIL_PURPOSE,
        automatic: true,
      },
    ]);
    expect(reset.requiresService).toBe(false);
  });

  it("owns mailbox and approved CUA operations, and reads item plaintext", () => {
    expect(reset.operationIds).toEqual([
      "password_reset.mailboxes.manage",
      "password_reset.cua.run",
      "password_reset.cua.configure",
    ]);
    expect(reset.keyAccess).toBe("item-plaintext");
  });
});
