import { describe, expect, it } from "vitest";
import { planWith } from "./__tests__/plan-with.js";
import {
  CAPABILITY_CATALOG,
  coreCapabilityIds,
  optionalCapabilityIds,
} from "./catalog.js";
import {
  FEATURES,
  type FeatureId,
  type FeatureProposal,
  dependentsOf,
  featureById,
  featureOf,
  featureState,
  heldOutside,
  isSwitchable,
  neededBy,
  switchCapability,
  switchFeature,
  withdrawnAlwaysOn,
} from "./features.js";

describe("FEATURES", () => {
  it("rolls every optional capability into exactly one feature, and nothing always-on", () => {
    const owners = new Map<string, string>();
    for (const feature of FEATURES) {
      for (const id of feature.capabilities) {
        expect(owners.has(id), `${id} in two features`).toBe(false);
        owners.set(id, feature.id);
      }
    }
    expect([...owners.keys()].sort()).toEqual(optionalCapabilityIds().sort());
    for (const id of coreCapabilityIds()) expect(featureOf(id)).toBeNull();
  });

  it("names every section once", () => {
    const titles = FEATURES.map((feature) => feature.title);
    expect(new Set(titles).size).toBe(titles.length);
  });

  it("is always something to switch: a section with nothing optional is an integration", () => {
    for (const feature of FEATURES) {
      expect(feature.capabilities.length, feature.id).toBeGreaterThan(0);
    }
    for (const id of ["backup.git-remote", "identity.site-broker"]) {
      expect(coreCapabilityIds(), id).toContain(id);
      expect(featureOf(id), id).toBeNull();
    }
  });

  it("names only always-on capabilities as what a section is backed by (ADR 0142)", () => {
    for (const feature of FEATURES) {
      for (const id of feature.backedBy ?? []) {
        expect(coreCapabilityIds(), `${feature.id}: ${id}`).toContain(id);
      }
    }
  });

  it("switches Connections, Access, Identity and item types (ADR 0153)", () => {
    expect(featureById("connections").capabilities).toEqual([
      "connectors.external",
    ]);
    expect(featureById("access").capabilities).toEqual(["access.authority"]);
    expect(featureById("identity").capabilities).toEqual([
      "identity.local-iam",
      "identity.siop",
      "identity.federation",
      "identity.ambient-sso",
    ]);
    expect(featureById("item-types").capabilities).toEqual([
      "vault.derived-records",
      "vault.passkey-records",
      "vault.certificate-records",
    ]);
    for (const id of [
      "connections",
      "access",
      "identity",
      "item-types",
    ] as const) {
      expect(isSwitchable(featureById(id)), id).toBe(true);
    }
  });

  it("does not offer a switch for a capability the distribution excludes", () => {
    const networking = featureById("networking");
    expect(isSwitchable(networking)).toBe(true);
    const excluded = planWith(
      [],
      new Map([
        ["networking.tailnet", { distributed: false }],
        ["networking.tailnet-devices", { distributed: false }],
      ]),
    );
    expect(isSwitchable(networking, excluded)).toBe(false);
  });

  it("keeps a switch for an already approved capability", () => {
    const approved = planWith(
      ["connectors.external"],
      new Map([["connectors.external", { distributed: false }]]),
    );
    expect(isSwitchable(featureById("connections"), approved)).toBe(true);
  });
});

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

type ToggleOptions = Partial<FeatureProposal> & {
  approved?: FeatureProposal["roots"];
  capability?: Parameters<typeof switchCapability>[2];
  catalog?: Parameters<typeof switchFeature>[4];
};
function toggle(
  id: FeatureId,
  on: boolean,
  {
    roots = [],
    alternatives = {},
    approved = roots,
    capability,
    catalog = CAPABILITY_CATALOG,
  }: ToggleOptions = {},
) {
  const current = { roots, alternatives };
  const plan = planWith(approved);
  const feature = featureById(id);
  return capability === undefined
    ? switchFeature(current, feature, on, plan, catalog)
    : switchCapability(current, feature, capability, on, plan, catalog);
}

describe("switchFeature", () => {
  it("adds every capability behind a feature and keeps the other roots", () => {
    const next = toggle("sharing", true, { roots: ["wallet.spending"] });
    expect(next.roots).toEqual([
      "wallet.spending",
      "sharing.live",
      "sharing.household",
      "sharing.trusted-contacts",
      "sharing.relay",
    ]);
  });

  it("does not auto-enable Self-issued OpenID or Ambient SSO when Identity is switched on", () => {
    const next = toggle("identity", true);
    expect(next.roots).toEqual(["identity.local-iam", "identity.federation"]);
    expect(next.roots).not.toContain("identity.siop");
    expect(next.roots).not.toContain("identity.ambient-sso");
  });

  it("still adds Self-issued OpenID when its tile is switched on alone", () => {
    const next = toggle("identity", true, { capability: "identity.siop" });
    expect(next.roots).toEqual(["identity.siop"]);
  });

  it("chooses an alternative the switch itself adds, so the review is not blocked", () => {
    const next = toggle("sharing", true);
    expect(next.alternatives).toEqual({ transport: "sharing.drops" });
  });

  it("keeps a choice already made", () => {
    const next = toggle("sharing", true, {
      alternatives: { transport: "sharing.drops" },
    });
    expect(next.alternatives).toEqual({ transport: "sharing.drops" });
  });

  it("removes every capability behind a feature when switched off", () => {
    const next = toggle("ai", false, {
      roots: ["agents.webmcp", "support.local-ai", "wallet.spending"],
    });
    expect(next.roots).toEqual(["wallet.spending"]);
  });

  it("forgets the alternative choices a feature made when it is switched off", () => {
    const next = toggle("sharing", false, {
      roots: ["sharing.drops", "sharing.household"],
      alternatives: { transport: "sharing.drops", other: "wallet.spending" },
    });
    expect(next.alternatives).toEqual({ other: "wallet.spending" });
  });

  it("keeps a choice a root outside the feature still answers to", () => {
    const catalog = {
      ...CAPABILITY_CATALOG,
      capabilities: CAPABILITY_CATALOG.capabilities.map((entry) =>
        entry.id === "wallet.spending"
          ? {
              ...entry,
              alternatives: [{ slot: "transport", oneOf: ["sharing.drops"] }],
            }
          : entry,
      ),
    };
    const next = toggle("sharing", false, {
      roots: ["sharing.drops", "sharing.household", "wallet.spending"],
      alternatives: { transport: "sharing.drops" },
      catalog,
    });
    expect(next.roots).toEqual(["wallet.spending"]);
    expect(next.alternatives).toEqual({ transport: "sharing.drops" });
  });

  it("drops a root that has since become always-on", () => {
    const next = toggle("identity", false, {
      roots: ["identity.site-broker", "wallet.spending"],
      approved: [],
    });
    expect(next.roots).toEqual(["wallet.spending"]);
  });
});

describe("switchCapability", () => {
  it("adds one capability of a section and answers the slot it needs", () => {
    const next = toggle("sharing", true, { capability: "sharing.household" });
    expect(next.roots).toEqual(["sharing.household"]);
    expect(next.alternatives).toEqual({ transport: "sharing.drops" });
  });

  it("removes only that capability and keeps its section's others", () => {
    const next = toggle("ai", false, {
      roots: ["support.local-ai", "support.remote-ai"],
      capability: "support.remote-ai",
    });
    expect(next.roots).toEqual(["support.local-ai"]);
  });
});

describe("neededBy", () => {
  function needsDrops(roots: FeatureProposal["roots"]) {
    return neededBy(
      { roots, alternatives: { transport: "sharing.drops" } },
      "sharing.drops",
      CAPABILITY_CATALOG,
    );
  }
  it("names the kept root whose slot the capability answers", () => {
    expect(needsDrops(["sharing.drops", "sharing.household"])).toEqual([
      "sharing.household",
    ]);
  });

  it("names nobody once that root is gone, or for a capability no slot chose", () => {
    expect(needsDrops(["sharing.drops"])).toEqual([]);
    expect(
      neededBy(
        { roots: ["sharing.household"], alternatives: {} },
        "support.local-ai",
        CAPABILITY_CATALOG,
      ),
    ).toEqual([]);
  });
});

describe("withdrawnAlwaysOn", () => {
  it("names the always-on capabilities the plan does not run, and nothing optional", () => {
    const withdrawn = {
      approved: false,
      reasons: ["PROHIBITED_BY_INSTANCE" as const],
    };
    const plan = planWith(
      [],
      new Map([
        ["identity.site-broker", withdrawn],
        ["backup.git-remote", withdrawn],
      ]),
    );
    expect(withdrawnAlwaysOn(plan)).toEqual([
      "backup.git-remote",
      "identity.site-broker",
    ]);
    expect(withdrawnAlwaysOn(null)).toEqual([]);
  });
});

describe("dependentsOf and heldOutside", () => {
  const plan = planWith(
    ["identity.local-iam", "identity.siop", "enterprise.ca-administration"],
    new Map([
      ["identity.local-iam", { dependencyOf: ["identity.siop"] }],
      [
        "access.authority",
        { approved: true, dependencyOf: ["enterprise.ca-administration"] },
      ],
      [
        "identity.federation",
        { dependencyOf: ["enterprise.directory-provisioning"] },
      ],
    ]),
  );

  it("names the approved capabilities that run on one, and not the ones that do not run", () => {
    expect(dependentsOf(plan, "identity.local-iam")).toEqual(["identity.siop"]);
    expect(dependentsOf(plan, "identity.federation")).toEqual([]);
    expect(dependentsOf(plan, "support.local-ai")).toEqual([]);
    expect(dependentsOf(null, "identity.local-iam")).toEqual([]);
  });

  it("names what a section would leave behind, never its own capabilities", () => {
    expect(heldOutside(plan, featureById("access"))).toEqual([
      "enterprise.ca-administration",
    ]);
    expect(heldOutside(plan, featureById("identity"))).toEqual([]);
    expect(heldOutside(null, featureById("access"))).toEqual([]);
  });
});
