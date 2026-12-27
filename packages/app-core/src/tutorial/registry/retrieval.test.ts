import { CAPABILITIES } from "@opensesame/capability-registry";
import { SUPPORT_LIMITS } from "@opensesame/support-agent";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { capabilitiesForContext } from "./capability-context.js";
import { buildSupportPageContext } from "./context.js";
import { HELP_TOPICS } from "./goals.js";
import { rankHelpTopics, searchHelpTopics } from "./goals-search.js";
import { registerTutorialRealm } from "./optional-tutorials.test-support.js";
import { isKnownGuideRoute, mergedGuideRoutes } from "./routes.js";

// The identity topics are the identity capability's; retrieval can only find
// them on a deployment that has it.
let revokeRealm = () => {};
beforeAll(() => {
  revokeRealm = registerTutorialRealm();
});
afterAll(() => revokeRealm());

/**
 * The question that started this: asked on the Identity screen, the on-device
 * model invented a tab and a button. The written help had the answer under a
 * title no substring of "add a user" reaches, which is what the authored
 * keywords are for.
 */
describe("rankHelpTopics", () => {
  it("finds the account topic for a question phrased with 'user'", () => {
    const ranked = rankHelpTopics("how do I add a user?", "/identity");
    expect(ranked[0]?.topic.id).toBe("help.identity.account.add");
    expect(ranked[0]?.strong).toBe(true);
    const ids = ranked.map((entry) => entry.topic.id);
    expect(ids).toContain("help.account.register");
    // The vault topic shares the word "add" and nothing else; it ranks below.
    const vault = ids.indexOf("help.vault.item.create");
    expect(vault === -1 || vault > ids.indexOf("help.account.register")).toBe(
      true,
    );
  });

  it("is confident only on a keyword or a title word plus more", () => {
    const weak = rankHelpTopics("where is the thing", "/vault");
    expect(weak.every((entry) => !entry.strong)).toBe(true);
    const strong = rankHelpTopics("weak or reused passwords", "/vault");
    expect(strong[0]?.topic.id).toBe("help.vault.health.review");
    expect(strong[0]?.strong).toBe(true);
  });

  it("returns nothing for a question made of stopwords", () => {
    expect(rankHelpTopics("how do I?", "/vault")).toEqual([]);
    expect(rankHelpTopics("", "/vault")).toEqual([]);
  });

  it("respects the route a topic is scoped to", () => {
    const onVault = rankHelpTopics("unlock the vault", "/vault");
    expect(onVault.map((entry) => entry.topic.id)).not.toContain("help.unlock");
    const onUnlock = rankHelpTopics("unlock the vault", "/unlock");
    expect(onUnlock[0]?.topic.id).toBe("help.unlock");
    const anywhere = rankHelpTopics("unlock the vault");
    expect(anywhere.map((entry) => entry.topic.id)).toContain("help.unlock");
  });

  it("is deterministic and keeps authored order among equals", () => {
    const first = rankHelpTopics("add", "/identity");
    const second = rankHelpTopics("add", "/identity");
    expect(first).toEqual(second);
    const tied = first.filter((entry) => entry.score === first[0]?.score);
    const authored = HELP_TOPICS.map((topic) => topic.id);
    for (let index = 1; index < tied.length; index += 1) {
      expect(authored.indexOf(tied[index]?.topic.id ?? "")).toBeGreaterThan(
        authored.indexOf(tied[index - 1]?.topic.id ?? ""),
      );
    }
  });
});

describe("searchHelpTopics", () => {
  it("ranks by words and falls back to a substring of the prose", () => {
    expect(searchHelpTopics("add a user")[0]?.id).toBe(
      "help.identity.account.add",
    );
    // "kdbx" is a keyword. "ock besi" is no word of any topic, so the
    // ranking finds nothing and only a substring of the lock answer
    // ("Lock besips the vault keys…") reaches it.
    expect(searchHelpTopics("kdbx")[0]?.id).toBe("help.vault.import");
    expect(rankHelpTopics("ock besi")).toEqual([]);
    expect(searchHelpTopics("ock besi").map((topic) => topic.id)).toEqual([
      "help.lock",
    ]);
    expect(searchHelpTopics("   ")).toBe(HELP_TOPICS);
  });

  it("every topic declares at least three keywords", () => {
    for (const topic of HELP_TOPICS) {
      expect(topic.keywords.length, topic.id).toBeGreaterThanOrEqual(3);
    }
  });
});

describe("capability context", () => {
  // Route scoping only has something to scope once the optional capabilities
  // are in the plan; with nothing registered the shell is vault and settings.
  let revokeRealm = () => {};
  beforeAll(() => {
    revokeRealm = registerTutorialRealm();
  });
  afterAll(() => revokeRealm());

  describe("authored route-scoped capability context", () => {
    it("retains every PWA capability somewhere without raising the per-page budget", () => {
      const seen = new Set<string>();
      for (const route of mergedGuideRoutes()) {
        const capabilities = capabilitiesForContext(CAPABILITIES, route.id, []);
        expect(capabilities.length).toBeLessThanOrEqual(
          SUPPORT_LIMITS.maxCapabilities,
        );
        for (const capability of capabilities) seen.add(capability.id);
      }
      expect([...seen].sort()).toEqual(
        CAPABILITIES.filter((item) => item.surfaces.pwa !== null)
          .map((item) => item.id)
          .sort(),
      );
    });

    it("places browser pairing and identity verification on their relevant routes", () => {
      const ids = (route: string) =>
        capabilitiesForContext(CAPABILITIES, route, []).map((item) => item.id);
      expect(ids("/settings/features")).toContain("browser.pairing.begin");
      expect(ids("/settings/features")).toContain(
        "browser.identity.authenticate",
      );
      expect(ids("/connections")).toContain("browser.identity.authenticate");
      expect(ids("/vault")).not.toContain("browser.identity.authenticate");
      expect(ids("/vault")).not.toContain("browser.pairing.begin");
      expect(ids("/access-review")).not.toContain("tasks.list");
    });

    it("does not let unrelated registry growth fill another route's model context", () => {
      const unrelated = CAPABILITIES.find(
        (item) => item.id === "browser.identity.authenticate",
      );
      expect(unrelated).toBeDefined();
      if (!unrelated)
        throw new Error("Missing verification regression fixture");
      const extended = [
        ...CAPABILITIES,
        ...Array.from({ length: 100 }, () => unrelated),
      ];
      expect(capabilitiesForContext(extended, "/vault", [])).toEqual(
        capabilitiesForContext(CAPABILITIES, "/vault", []),
      );
    });

    it("admits off-route capabilities when authored help answers that question", () => {
      const context = buildSupportPageContext({
        pageId: "pages",
        route: "/vault",
        hostReachable: false,
        identityReachable: false,
        question: "How do I pair this browser with the local host?",
      });
      expect(context.help.some((entry) => entry.goal === "browser.pair")).toBe(
        true,
      );
      expect(
        context.capabilities.find(
          (entry) => entry.id === "browser.pairing.begin",
        ),
      ).toMatchObject({ available: false });
      expect(context.capabilities.length).toBeLessThanOrEqual(
        SUPPORT_LIMITS.maxCapabilities,
      );
    });

    it("fails on an unscoped addition instead of silently dropping it", () => {
      const base = CAPABILITIES.find((item) => item.surfaces.pwa !== null);
      if (!base) throw new Error("Missing PWA fixture");
      expect(() =>
        capabilitiesForContext([{ ...base, id: "new.unscoped" }], "/vault", []),
      ).toThrow("support_capability_scope_missing:new.unscoped");
      expect(
        mergedGuideRoutes().every((route) => isKnownGuideRoute(route.id)),
      ).toBe(true);
    });
  });
});
