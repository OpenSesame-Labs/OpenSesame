/** @vitest-environment jsdom */
import { CAPABILITIES } from "@opensesame/capability-registry";
import {
  SUPPORT_LIMITS,
  sanitizeSupportRequest,
  supportVocabulary,
} from "@opensesame/support-agent";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { registerContributionForTest } from "../../lib/contributions.js";
import {
  noteWebMcpAccepted,
  noteWebMcpFailure,
  noteWebMcpRegistered,
  resetWebMcpRegistrationForTests,
} from "../../webmcp/registration.js";
import { capabilitiesForContext } from "./capability-context.js";
import { type PageContextInput, buildSupportPageContext } from "./context.js";
import { registerTutorialRealm } from "./optional-tutorials.test-support.js";
import { GUIDE_PREDICATES } from "./predicates.js";
import {
  guideRouteWithin,
  isKnownGuideRoute,
  mergedGuideRoutes,
} from "./routes.js";
import { declareGuidePredicate, resetGuidePredicatesForTest } from "./state.js";

// Connections, Identity and their routes are contributions; these facts
// only exist on a deployment whose plan approved those capabilities.
beforeAll(registerTutorialRealm);

function pageContext(overrides: Partial<PageContextInput> = {}) {
  return buildSupportPageContext({
    pageId: "pages",
    route: "/vault",
    hostReachable: true,
    identityReachable: true,
    ...overrides,
  });
}

describe("the route a model is told it is on", () => {
  it("passes a registered route through unchanged", () => {
    for (const route of mergedGuideRoutes()) {
      const context = pageContext({ route: route.id });
      expect(context.route).toBe(route.id);
      expect(context.routes.map((entry) => entry.id)).toContain(route.id);
    }
  });

  /**
   * The adversarial sweep found this reachable only by convention: the route
   * was caller-supplied and length-bounded, but never checked for membership.
   * A route the registry does not know must not reach a model as though the
   * app were standing on it — the model would scope its whole answer to a
   * place that does not exist.
   */
  it("refuses a route the registry does not declare", () => {
    const hostile = [
      "/admin/secrets",
      "/vault/../admin",
      "/not-a-route",
      "",
      "vault",
    ];
    for (const route of hostile) {
      const context = pageContext({ route });
      expect(context.route, `${route} survived`).toBe("/vault");
    }
  });

  it("scopes targets and goals to the corrected route, not the supplied one", () => {
    const corrected = pageContext({
      route: "/admin/secrets",
    });
    const vault = pageContext();
    expect(corrected.targets.map((target) => target.id)).toEqual(
      vault.targets.map((target) => target.id),
    );
    expect(corrected.goals.map((goal) => goal.id)).toEqual(
      vault.goals.map((goal) => goal.id),
    );
  });
});

describe("a route scope", () => {
  /**
   * `/vault/health` really is inside `/vault`, and a target scoped to the
   * section belongs on both. That is what the prefix is for.
   */
  it("contains a nested route", () => {
    expect(guideRouteWithin("/vault/health", "/vault")).toBe(true);
    expect(guideRouteWithin("/vault", "/vault")).toBe(true);
  });

  /**
   * A bare `startsWith` would make `/access` a prefix of `/access-review` and
   * scope every `/access` target, goal and help topic onto an unrelated
   * screen — telling a model that controls are on the page that are not.
   * Nothing collides among today's declared routes, so only this test would
   * notice the day a hyphenated sibling is added.
   */
  it("stops at a segment boundary", () => {
    expect(guideRouteWithin("/access-review", "/access")).toBe(false);
    expect(guideRouteWithin("/vaults", "/vault")).toBe(false);
    expect(guideRouteWithin("/settings-advanced", "/settings")).toBe(false);
  });
});

describe("an authored list that outgrows its model budget", () => {
  afterEach(() => {
    resetGuidePredicatesForTest();
    for (const predicate of GUIDE_PREDICATES) declareGuidePredicate(predicate);
  });

  /**
   * Every list in the page context is authored in this repository, so
   * outgrowing a budget is our mistake — and a silent `slice` hides it
   * perfectly: the model simply stops being told about whatever fell off the
   * end, with nothing red and nothing logged. The ADR 0065 capability list is
   * the one already close to its ceiling, and it grows on somebody else's
   * merge rather than on ours, so the failure has to be the loud kind.
   *
   * State facts are the list a test can actually grow, and they share the one
   * guard, so this pins the behaviour for all five.
   */
  it("stops a developer rather than quietly shrinking the context", () => {
    resetGuidePredicatesForTest();
    for (let index = 0; index <= SUPPORT_LIMITS.maxStateFacts; index += 1) {
      declareGuidePredicate({
        id: `test.fact-${index}`,
        description: "A fact declared to overrun the budget.",
        read: () => true,
      });
    }
    expect(pageContext).toThrowError(/support_context_budget_exceeded:state/);
  });

  it("stays within budget with the registry as authored", () => {
    expect(pageContext).not.toThrow();
  });

  it("retains every contributed route through egress and guide validation", () => {
    const context = pageContext();
    const expected = mergedGuideRoutes().map((route) => route.id);
    const sanitized = sanitizeSupportRequest({
      question: "Where can I go?",
      history: [],
      context,
    });
    expect(context.routes.map((route) => route.id)).toEqual(expected);
    expect(supportVocabulary(sanitized.context).routes).toEqual(expected);
    expect(expected).toContain("/settings/notifications");
    expect(expected).toContain("/wallet");
  });

  it("still stops a developer if contributed routes outgrow the budget", () => {
    const count = SUPPORT_LIMITS.maxRoutes - mergedGuideRoutes().length + 1;
    expect(count).toBeGreaterThan(0);
    const revokes = Array.from({ length: count }, (_, index) =>
      registerContributionForTest("tutorial-route", {
        id: `/test-budget-${index}`,
        title: "A synthetic route",
      }),
    );
    try {
      expect(pageContext).toThrowError(
        /support_context_budget_exceeded:routes/,
      );
    } finally {
      for (const revoke of revokes) revoke();
    }
  });
});

describe("the written help a model is shown", () => {
  it("is retrieved for the question, best match first, with its prose", () => {
    const context = pageContext({
      route: "/identity",
      question: "how do I add a user?",
    });
    expect(context.help[0]?.id).toBe("help.identity.account.add");
    expect(context.help[0]?.answer).toContain("Add a sign-in provider");
    expect(context.help[0]?.goal).toBe("identity.account.add");
    expect(context.help.length).toBeLessThanOrEqual(
      SUPPORT_LIMITS.maxHelpEntries,
    );
  });

  it("is empty without a question, and says nothing about a blank one", () => {
    expect(pageContext().help).toEqual([]);
    expect(pageContext({ question: "  " }).help).toEqual([]);
  });
});

describe("the tools a model is told this page implements", () => {
  afterEach(resetWebMcpRegistrationForTests);

  const status = {
    name: "opensesame_status",
    description: "Vault status.",
    scope: "boot",
  } as const;
  const health = {
    name: "opensesame_health",
    description: "Plane health.",
    scope: "boot",
  } as const;

  it("come from the registration store, with whether the browser exposes them", () => {
    expect(pageContext().tools).toEqual([]);
    noteWebMcpRegistered("document", "boot", [status, health]);
    noteWebMcpFailure({ name: "opensesame_health", reason: "refused" });
    noteWebMcpAccepted("opensesame_status");
    expect(pageContext().tools).toEqual([
      {
        name: "opensesame_status",
        description: "Vault status.",
        exposed: true,
      },
      {
        name: "opensesame_health",
        description: "Plane health.",
        exposed: false,
      },
    ]);
  });

  it("report a browser without a model context as implemented but unexposed", () => {
    noteWebMcpRegistered(null, "boot", [status]);
    expect(pageContext().tools[0]?.exposed).toBe(false);
  });
});

describe("authored route-scoped capability context", () => {
  const ids = (route: string) =>
    capabilitiesForContext(CAPABILITIES, route, []).map((item) => item.id);

  it("retains every PWA capability somewhere without raising the per-page budget", () => {
    const seen = new Set<string>();
    for (const route of mergedGuideRoutes()) {
      const capabilities = ids(route.id);
      expect(capabilities.length).toBeLessThanOrEqual(
        SUPPORT_LIMITS.maxCapabilities,
      );
      for (const id of capabilities) seen.add(id);
    }
    expect([...seen].sort()).toEqual(
      CAPABILITIES.filter((item) => item.surfaces.pwa !== null)
        .map((item) => item.id)
        .sort(),
    );
  });

  it("places browser pairing and identity verification on their relevant routes", () => {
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
    if (!unrelated) throw new Error("Missing verification regression fixture");
    const extended = [
      ...CAPABILITIES,
      ...Array.from({ length: 100 }, () => unrelated),
    ];
    expect(capabilitiesForContext(extended, "/vault", [])).toEqual(
      capabilitiesForContext(CAPABILITIES, "/vault", []),
    );
  });

  it("admits off-route capabilities when authored help answers that question", () => {
    const context = pageContext({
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
