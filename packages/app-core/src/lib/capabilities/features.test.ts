import { describe, expect, it } from "vitest";
import { FEATURE_BINDING_CATEGORIES } from "../../sections/connections/shared.js";
import { catalogProviders } from "../connector-catalog.js";
import { getBundledProviders } from "../embedded-catalog.js";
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
  heldOutside,
  isSwitchable,
  neededBy,
  switchCapability,
  switchFeature,
  withdrawnAlwaysOn,
} from "./features.js";
import {
  BUILT_IN_INTEGRATIONS,
  INTEGRATIONS,
  type IntegrationId,
} from "./integrations.js";

function sectionRules(sections: typeof FEATURES | typeof INTEGRATIONS) {
  it("names every section once", () => {
    for (const key of ["id", "title"] as const) {
      const values = sections.map((row) => row[key]);
      expect(new Set(values).size).toBe(values.length);
    }
  });
  it("names only always-on capabilities as what a section is backed by (ADR 0142)", () => {
    for (const section of sections)
      for (const id of section.backedBy ?? [])
        expect(coreCapabilityIds(), `${section.id}: ${id}`).toContain(id);
  });
}

describe("FEATURES", () => {
  it("rolls every optional capability into exactly one feature, and nothing always-on", () => {
    const ids = FEATURES.flatMap((feature) => feature.capabilities);
    const seen = new Set<string>();
    for (const id of ids) {
      expect(seen.has(id), `${id} in two features`).toBe(false);
      seen.add(id);
    }
    expect(ids.sort()).toEqual(optionalCapabilityIds().sort());
    for (const id of coreCapabilityIds()) expect(featureOf(id)).toBeNull();
  });

  sectionRules(FEATURES);

  it("is always something to switch: a section with nothing optional is an integration", () => {
    for (const feature of FEATURES)
      expect(feature.capabilities.length, feature.id).toBeGreaterThan(0);
    for (const id of ["backup.git-remote", "identity.site-broker"]) {
      expect(coreCapabilityIds(), id).toContain(id);
      expect(featureOf(id), id).toBeNull();
    }
  });

  it("switches Connections, Access, Identity and item types (ADR 0153)", () => {
    const switches = (id: FeatureId, ...capabilities: string[]) => {
      const feature = featureById(id);
      expect(feature.capabilities).toEqual(capabilities);
      expect(isSwitchable(feature), id).toBe(true);
    };
    switches("connections", "connectors.external");
    switches("access", "access.authority");
    switches(
      "identity",
      "identity.local-iam",
      "identity.siop",
      "identity.federation",
      "identity.ambient-sso",
    );
    switches(
      "item-types",
      "vault.derived-records",
      "vault.passkey-records",
      "vault.certificate-records",
    );
  });

  const excluding = (approved: string[], ...ids: string[]) =>
    planWith(approved, new Map(ids.map((id) => [id, { distributed: false }])));

  it("does not offer a switch for a capability the distribution excludes", () => {
    const networking = featureById("networking");
    expect(isSwitchable(networking)).toBe(true);
    const hidden = ["networking.tailnet", "networking.tailnet-devices"];
    const excluded = excluding([], ...hidden);
    expect(isSwitchable(networking, excluded)).toBe(false);
  });

  it("keeps a switch for an already approved capability", () => {
    const approved = excluding(["connectors.external"], "connectors.external");
    expect(isSwitchable(featureById("connections"), approved)).toBe(true);
  });
});

describe("INTEGRATIONS", () => {
  sectionRules(INTEGRATIONS);
  const homes = INTEGRATIONS.flatMap((entry) => entry.providerCategories);
  const section = (id: IntegrationId) =>
    INTEGRATIONS.find((entry) => entry.id === id);
  it("gives every offered connector family one section while removing legacy local storage", () => {
    expect(new Set(homes).size).toBe(homes.length);
    const bound = INTEGRATIONS.flatMap((entry) =>
      entry.id === "services" ? [] : entry.providerCategories,
    );
    const offered = FEATURE_BINDING_CATEGORIES.filter(
      (id) => id !== "local_storage",
    );
    expect(bound.sort()).toEqual(offered.sort());
    expect(homes).not.toContain("local_storage");
  });

  it("is no feature flag: a connector is configured by reference", () => {
    for (const entry of INTEGRATIONS)
      expect(entry, entry.id).not.toHaveProperty("capabilities");
    for (const feature of FEATURES)
      expect(feature, feature.id).not.toHaveProperty("providerCategories");
  });

  it("extends the feature it shares an id with, under the same name", () => {
    for (const entry of INTEGRATIONS) {
      const shared = FEATURES.find((feature) => feature.id === entry.id);
      expect(entry.extendsFeature, entry.id).toBe(shared?.id);
      if (shared !== undefined) {
        expect(entry.title, entry.id).toBe(featureById(shared.id).title);
      }
    }
  });

  it("leaves the built-in functions with no feature section at all (ADR 0142)", () => {
    expect([...BUILT_IN_INTEGRATIONS].sort()).toEqual([
      "backups",
      "cloud-secret-storage",
      "encryption",
      "password-managers",
      "services",
    ]);
    const ids = FEATURES.map((feature) => feature.id);
    for (const id of BUILT_IN_INTEGRATIONS) expect(ids, id).not.toContain(id);
  });

  it("gives the finite native business/API categories a Services home without exposing internal categories", () => {
    const services = section("services");
    const categories = services?.providerCategories;
    expect(categories).toEqual([
      "developer",
      "productivity",
      "communication",
      "storage",
      "crm",
    ]);
    expect(services).not.toHaveProperty("extendsFeature");
    for (const category of categories ?? [])
      expect(FEATURE_BINDING_CATEGORIES).not.toContain(category);
    const bundled = ["linear", "vercel"];
    const more = ["microsoft", "slack", "sentry", "box", "hubspot"];
    for (const [providers, expected] of [
      [getBundledProviders(), bundled],
      [catalogProviders(), [...bundled, ...more]],
    ] as const) {
      const ids = providers
        .filter((row) => categories?.includes(row.category))
        .map((row) => row.id);
      expect(ids).toEqual(expect.arrayContaining([...expected]));
    }
    for (const category of ["custom", "testing", "local_storage"])
      expect(homes).not.toContain(category);
  });

  it("puts git providers under Backups and AI provider connections under AI", () => {
    for (const [id, categories] of [
      ["backups", ["backup_recovery"]],
      ["ai", ["agent_harnesses", "ai_model_provider"]],
      ["password-reset", ["cua_runtime"]],
    ] as const)
      expect(section(id)?.providerCategories).toEqual(categories);
    for (const entry of INTEGRATIONS)
      expect(entry).not.toHaveProperty("models");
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
