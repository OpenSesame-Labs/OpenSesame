import { beforeAll, describe, expect, it } from "vitest";
import { FEATURES, isSwitchable } from "../../lib/capabilities/features.js";
import { INTEGRATIONS } from "../../lib/capabilities/integrations.js";
import { tutorialLibrary } from "./areas.js";
import { CAPABILITY_TUTORIALS } from "./capability-tutorials.js";
import { CONNECTOR_WALK_GOALS } from "./connections-catalog.js";
import { CONNECTIONS_GOALS } from "./connections-goals.js";
import { FEATURE_GOALS, FEATURE_TUTORIALS } from "./feature-goals.js";
import { type GuideGoalDescriptor, goalSections } from "./goal-types.js";
import { guideGoal, mergedGuideGoals } from "./goals.js";
import {
  INTEGRATION_GOALS,
  INTEGRATION_TUTORIALS,
} from "./integration-goals.js";
import { registerTutorialRealm } from "./optional-tutorials.test-support.js";
import { isKnownGuideRoute } from "./routes.js";

const PROMISES_A_SWITCH = /\bswitch(?:es)?\b|\bturn on\b/i;

/** What the tour says of a switch, less the sentences that deny one. */
function expectNoSwitch(goal: GuideGoalDescriptor) {
  for (const text of [goal.title, goal.guide]) {
    const claim = text.replace(/\bno switch\b/gi, "");
    expect(claim, text).not.toMatch(PROMISES_A_SWITCH);
  }
}

const featureGoal = (id: string) =>
  FEATURE_GOALS.find((entry) => entry.id === id);
const integrationGoal = (id: string) =>
  INTEGRATION_GOALS.find((entry) => entry.id === id);

describe("feature tours on a default plan", () => {
  for (const feature of FEATURES) {
    const goalId = FEATURE_TUTORIALS[feature.id];
    const goal = featureGoal(goalId);
    if (!goal) continue;
    const switchable =
      isSwitchable(feature, null, { identityApi: true }) ||
      isSwitchable(feature, null, { identityApi: false });

    it(`${feature.id}: ${switchable ? "may" : "does not"} promise a switch`, () => {
      if (switchable) return;
      expectNoSwitch(goal);
    });
  }

  it("names the usage setting and discloses what the recipient sees", () => {
    const goal = featureGoal("feature.telemetry");
    expect(goal?.title).toBe("Usage reports");
    expect(FEATURES.find((entry) => entry.id === "telemetry")?.title).toBe(
      goal?.title,
    );
    expect(goal?.guide).toContain("IP address");
    expect(goal?.guide).toContain("replay");
    expect(goal?.guide).not.toMatch(/anonymous/i);
  });

  it("keeps optional automation out of mailbox setup", () => {
    const ai = featureGoal("feature.ai")?.guide;
    const reset = featureGoal("feature.password-reset")?.guide;
    expect(ai).toContain("Settings › Features › AI");
    expect(reset).toContain("Reset email");
    expect(reset).not.toContain("Features › AI");
  });

  it("covers the sections that have no surface of their own", () => {
    for (const id of ["certificates", "telemetry"]) {
      const feature = FEATURES.find((entry) => entry.id === id);
      if (!feature) throw new Error("feature missing");
      expect(isSwitchable(feature)).toBe(false);
    }
  });

  it("sends certs.issue to the vault walkthrough while Pages has no Host issuance surface", () => {
    expect(CAPABILITY_TUTORIALS["certs.issue"]).toBe("vault.item.create");
  });
});

describe("integration tours", () => {
  for (const integration of INTEGRATIONS) {
    const goalId = INTEGRATION_TUTORIALS[integration.id];
    const goal = integrationGoal(goalId);
    if (!goal) continue;

    it(`${integration.id}: connects by reference and promises no switch`, () => {
      // A third party is configured on its own page, so an integration has no
      // switch; the switch is the feature's, on Settings › Features.
      expectNoSwitch(goal);
    });
  }

  it("keeps provider tours out of the feature list, and switch tours out of this one", () => {
    for (const [goals, prefix] of [
      [FEATURE_GOALS, "feature."],
      [INTEGRATION_GOALS, "integration."],
    ] as const) {
      expect(goals.every((goal) => goal.id.startsWith(prefix))).toBe(true);
    }
    const featureIds = new Set(FEATURES.map((feature) => String(feature.id)));
    for (const retired of [
      "encryption",
      "backups",
      "password-managers",
      "cloud-secret-storage",
      "local-storage",
    ]) {
      expect(featureIds.has(retired), retired).toBe(false);
      expect(featureGoal(`feature.${retired}`), retired).toBeUndefined();
    }
  });
});

describe("the provider walk", () => {
  // The goal files ship as data alone, so each repeats the walk.
  const walk = (guide: string) =>
    guide.slice(
      guide.indexOf('wait target "connections.page"'),
      guide.indexOf("success"),
    );
  it("is the same in every tour that connects a provider", () => {
    const create = CONNECTIONS_GOALS.find((g) => g.id === "connection.create");
    const expected = walk(create?.guide ?? "");
    expect(expected).toContain("connections.connect.complete");
    for (const id of CONNECTOR_WALK_GOALS) {
      if (id.startsWith("integration."))
        expect(walk(integrationGoal(id)?.guide ?? "")).toBe(expected);
    }
  });
});

/**
 * Settings › Features holds the switches and Settings › Integrations the third
 * parties a feature connects to (ADR 0189). Each section has a tutorial, a
 * tour walks the one page its section is on, and a section is offered only
 * where its own page draws it.
 */
describe("the tutorials of Settings › Features and Settings › Integrations", () => {
  beforeAll(registerTutorialRealm);
  for (const [kind, page, sections, tutorials] of [
    ["feature", "Features", FEATURES, FEATURE_TUTORIALS],
    ["integration", "Integrations", INTEGRATIONS, INTEGRATION_TUTORIALS],
  ] as const) {
    const goals = new Map(Object.entries(tutorials));
    it(`opens a tutorial for every section of Settings › ${page}`, () => {
      for (const { id } of sections) {
        const goal = goals.get(id);
        expect(goal, `${id} has no tutorial`).toBeDefined();
        expect(guideGoal(goal ?? ""), `${id}: ${goal}`).not.toBeNull();
      }
      expect([...goals.keys()].sort()).toEqual(
        sections.map((row) => row.id).sort(),
      );
    });
    it(`walks every ${kind} tutorial through the one page its sections are on`, () => {
      for (const [id, goal] of goals) {
        const guide = guideGoal(goal)?.guide;
        const target = `${kind}.${id}`;
        const ownTour = goal.startsWith(`${kind}.`);
        expect(guide, goal).toBeDefined();
        if (kind === "integration" || ownTour)
          expect(guide, goal).toContain(`navigate "/settings/${kind}s"`);
        if (kind === "feature" && ownTour)
          expect(guide, goal).toContain(`focus "${target}"`);
        else expect(goalSections(guide ?? ""), goal).toContain(target);
        if (kind === "integration" && ownTour) expect(goal).toBe(target);
        expect(guide, goal).not.toContain("/settings/capabilities");
      }
    });
  }

  it("keeps a switch's tour on Features and a provider's on Integrations", () => {
    for (const { id, guide } of mergedGuideGoals()) {
      const feature = id.startsWith("feature.");
      if (!feature && !id.startsWith("integration.")) continue;
      const other = feature ? "integrations" : "features";
      expect(guide, id).not.toContain(`"/settings/${other}"`);
      expect(goalSections(guide), id).toEqual([id]);
    }
  });

  it("names a section by its full target id, feature or integration", () => {
    const guide = [
      'focus "feature.ai" "One." side=bottom',
      'focus "integration.ai" "Two." side=bottom',
      'focus "settings.model-provider" "Not a section." side=bottom',
    ].join("\n");
    expect(goalSections(guide)).toEqual(["feature.ai", "integration.ai"]);
  });
});

describe("what a section tour needs before it is offered", () => {
  beforeAll(registerTutorialRealm);
  const ids = (sectionDrawn: (target: string) => boolean) =>
    tutorialLibrary("/settings", { sectionDrawn }).flatMap((group) =>
      group.tutorials.map((entry) => entry.goal.id),
    );

  it("keeps model choices with the AI feature tour independently of its integration section", () => {
    const noIntegration = ids((id) => id !== "integration.ai");
    expect(noIntegration).toContain("settings.model-provider");
    expect(noIntegration).toContain("feature.ai");
    const noFeature = ids((id) => id !== "feature.ai");
    expect(noFeature).not.toContain("feature.ai");
    expect(noFeature).not.toContain("settings.model-provider");
  });

  it("asks for the section of the page a tour is on, not of the other page", () => {
    // Features and Integrations draw independently: a feature section that is
    // not drawn must not hide the tour of its integration, and the reverse.
    const noFeatures = ids((id) => !id.startsWith("feature."));
    const noIntegrations = ids((id) => !id.startsWith("integration."));
    expect(noFeatures).toContain("integration.identity");
    expect(noFeatures).not.toContain("feature.identity");
    expect(noIntegrations).toContain("feature.identity");
    expect(noIntegrations).not.toContain("integration.identity");
  });
});

describe("tutorial panel destinations", () => {
  beforeAll(registerTutorialRealm);
  it.each([
    ["vaults.manage", "/settings/vaults", "vaults.list"],
    ["vault.item-types.install", "/settings/item-types", "settings.item-types"],
    [
      "settings.model-provider",
      "/settings/features/ai/support.local-ai",
      "settings.model-provider",
    ],
    [
      "settings.local-notifications",
      "/settings/features/local-notifications",
      "settings.local-notifications",
    ],
  ])("navigates %s to the page that owns its target", (goal, route, target) => {
    expect(isKnownGuideRoute(route)).toBe(true);
    const guide = guideGoal(goal)?.guide;
    expect(guide).toBeDefined();
    const lines = guide?.split("\n") ?? [];
    const focus = lines.findIndex((line) =>
      line.startsWith(`focus "${target}"`),
    );
    expect(focus).toBeGreaterThan(0);
    const before = lines.slice(0, focus);
    const navigations = before.filter((line) => line.startsWith("navigate "));
    expect(navigations.at(-1)).toBe(`navigate "${route}"`);
    expect(before).toContain(`wait route "${route}" timeout=15000`);
  });
});
