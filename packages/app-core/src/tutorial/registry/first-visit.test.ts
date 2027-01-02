import { beforeAll, describe, expect, it, onTestFinished, vi } from "vitest";
import { tutorialStartsFrom } from "./areas.js";
import { mergedGuideTargets } from "./catalog.js";
import {
  FIRST_VISIT_TOURS,
  firstVisitCandidates,
  firstVisitTour,
} from "./first-visit.js";
import { GATE_GOALS } from "./gate-goals.js";
import { HELP_TOPICS, guideGoal, mergedGuideGoals } from "./goals.js";
import { registerTutorialRealm } from "./optional-tutorials.test-support.js";
import {
  GUIDE_OVERLAY_ROUTES,
  mergedGuideRoutes,
  scopeApplies,
} from "./routes.js";
import * as state from "./state.js";

beforeAll(registerTutorialRealm);

function mockPredicates() {
  const known = vi.spyOn(state, "isKnownGuidePredicate").mockReturnValue(true);
  const read = vi.spyOn(state, "readGuidePredicate");
  onTestFinished(() => {
    known.mockRestore();
    read.mockRestore();
  });
  return read;
}

describe("first-visit tours", () => {
  it("names only tutorials that exist", () => {
    for (const [route, goals] of Object.entries(FIRST_VISIT_TOURS)) {
      for (const id of goals) {
        expect(guideGoal(id), `${route} names ${id}`).not.toBeNull();
      }
    }
  });

  function expectStarts(route: string, ids: readonly string[]) {
    for (const id of ids) {
      const goal = guideGoal(id);
      if (goal === null) continue;
      expect(
        tutorialStartsFrom(goal, route),
        `${id} cannot start from ${route}`,
      ).toBe(true);
    }
  }

  it("names only tutorials that can start from their route", () => {
    for (const [route, goals] of Object.entries(FIRST_VISIT_TOURS)) {
      expectStarts(route, goals);
    }
  });

  it("gives every route a tour to introduce it", () => {
    // The two gate parents are scopes, not screens: nothing reports them.
    const parents = new Set(["/unlock", "/setup"]);
    for (const route of mergedGuideRoutes()) {
      if (parents.has(route.id)) continue;
      expect(
        firstVisitCandidates(route.id).length,
        `${route.id} introduces nothing`,
      ).toBeGreaterThan(0);
    }
  });

  it("inherits a parent's tours", () => {
    expect(firstVisitCandidates("/settings/features/unknown-child")).toEqual(
      FIRST_VISIT_TOURS["/settings/features"],
    );
    expect(firstVisitCandidates("/nowhere")).toEqual([]);
  });

  it.each(["/connections/github", "/settings/connections/github"])(
    "starts GitHub setup on %s without inheriting a different screen's tour",
    (route) => {
      expect(firstVisitTour(route, new Set())?.goal.id).toBe(
        "connection.github.setup",
      );
      expect(firstVisitCandidates(route)).not.toContain("settings.backup");
      expect(firstVisitCandidates(route)).not.toContain(
        "settings.integrations.review",
      );
      expect(
        firstVisitTour(route, new Set(["connection.github.setup"])),
      ).toBeNull();
    },
  );

  it("offers every tutorial from some screen", () => {
    const offered = new Set(
      mergedGuideRoutes().flatMap((route) => firstVisitCandidates(route.id)),
    );
    for (const goal of mergedGuideGoals()) {
      expect(offered.has(goal.id), `${goal.id} is offered nowhere`).toBe(true);
    }
  });

  it("offers a tutorial only where it can start", () => {
    for (const route of mergedGuideRoutes()) {
      // Inherited tours can start on their parent only. Check each route's own.
      if (route.id in FIRST_VISIT_TOURS)
        expectStarts(route.id, firstVisitCandidates(route.id));
    }
  });

  it("puts a section's own tours on its page, after the authored ones", () => {
    const features = firstVisitCandidates("/settings/features");
    expect(features[0]).toBe("settings.features.review");
    expect(features).toContain("feature.security-checks");
    expect(firstVisitCandidates("/settings/integrations")).toContain(
      "integration.password-reset",
    );
    // A section tour is not repeated on the Settings root it is scoped to.
    expect(firstVisitCandidates("/settings")).not.toContain(
      "feature.security-checks",
    );
  });

  it("offers a screen's first candidate, and nothing once one is answered", () => {
    const all = { holds: () => true };
    expect(firstVisitTour("/vault", new Set(), all)?.goal.id).toBe(
      "vault.item.first",
    );
    for (const id of ["vault.item.first", "shell.sections"])
      expect(firstVisitTour("/vault", new Set([id]), all)).toBeNull();
  });

  it("waits for account support instead of teaching an empty vault to lock", () => {
    const holds = (id: string) => id === "vault.empty";
    for (const route of ["/vault", "/vault/list"] as const) {
      expect(
        firstVisitTour(route, new Set(), { holds, installed: () => false }),
      ).toBeNull();
      expect(
        firstVisitTour(route, new Set(), { holds, installed: () => true })?.goal
          .id,
      ).toBe("vault.item.first");
    }
  });

  it("skips a tour whose requirement does not hold", () => {
    const full = { holds: (predicate: string) => predicate !== "vault.empty" };
    expect(firstVisitTour("/vault", new Set(), full)?.goal.id).toBe(
      "vault.item.find",
    );
  });

  it("does not substitute advanced tours for unavailable password tasks", () => {
    const options = { holds: () => false, installed: () => false };
    expect(firstVisitTour("/vault/item", new Set(), options)).toBeNull();
    expect(firstVisitTour("/vault/list", new Set(), options)).toBeNull();
  });

  it("offers nothing once every candidate is answered", () => {
    const answered = new Set<string>(FIRST_VISIT_TOURS["/settings/danger"]);
    expect(firstVisitTour("/settings/danger", answered)).toBeNull();
  });

  it("counts the steps it will say", () => {
    const tour = firstVisitTour("/settings/danger", new Set());
    expect(tour?.steps).toBeGreaterThan(0);
  });

  it("counts the create page and the password after it as one tour", () => {
    // The create page's passkey prompt plus the six-step walk.
    mockPredicates().mockReturnValue(true);
    const tour = firstVisitTour("/unlock/door", new Set());
    expect(tour?.goal.id).toBe("gate.front-door");
    expect(tour?.steps).toBe(7);
  });
});

/**
 * The tutorials of the gates (ADR 0166). The registry cannot see a screen, so
 * it holds each tour to the one thing it can: a tour is offered at a route,
 * and every control it points at is declared for that route.
 */
const POINTING = /^(?:focus|hint|annotate|wait target) "([^"]+)"/;

function pointedAt(guide: string): string[] {
  return guide
    .split("\n")
    .flatMap((line) => POINTING.exec(line.trim())?.[1] ?? []);
}

describe("the gate tutorials", () => {
  function eachGate(
    title: string,
    check: (goal: (typeof GATE_GOALS)[number]) => void,
  ) {
    it(title, () => GATE_GOALS.forEach(check));
  }

  eachGate("are scoped to gates, and to nothing else", ({ id, routes }) => {
    expect(routes.length, `${id} has no scope`).toBeGreaterThan(0);
    for (const route of routes) {
      expect(GUIDE_OVERLAY_ROUTES.has(route), `${id}: ${route}`).toBe(true);
    }
  });
  eachGate("are live in the registry under the ids they declare", ({ id }) => {
    expect(guideGoal(id), id).not.toBeNull();
  });
  eachGate(
    "never navigate: a gate has no section to move to",
    ({ guide, id }) => {
      expect(guide, id).not.toMatch(/^navigate /m);
    },
  );
  eachGate("give an instruction in every tutorial", ({ guide, id }) => {
    expect(guide, id).toMatch(/^(say|focus|hint|annotate) "/m);
  });

  it("point only at controls declared for the screen they are offered on", () => {
    const targets = new Map(
      mergedGuideTargets().map((target) => [target.id, target.routes]),
    );
    // The first-vault journey follows the person's choices across gates.
    const journey = [
      "/unlock/door",
      "/setup/choose",
      "/unlock/signin",
      "/unlock/form",
      "/unlock/passkey",
    ] as const;
    for (const goal of GATE_GOALS) {
      for (const id of pointedAt(goal.guide)) {
        const scopes = targets.get(id);
        const context = `${goal.id} points at ${id}`;
        expect(scopes, context).toBeDefined();
        if (!scopes) continue;
        if (goal.id === "gate.front-door") {
          expect(
            journey.some((route) => scopeApplies(scopes, route)),
            id,
          ).toBe(true);
          continue;
        }
        for (const route of goal.routes) {
          expect(scopeApplies(scopes, route), `${context} on ${route}`).toBe(
            true,
          );
        }
      }
    }
  });

  it("points beginners straight to the setup that includes passwords", () => {
    const guide = guideGoal("gate.setup.choose")?.guide ?? "";
    expect(pointedAt(guide)).toEqual(["setup.default"]);
    expect(guide).toContain("Select Default");
  });

  function creationGuide(id: string) {
    const read = mockPredicates();
    const goal = GATE_GOALS.find((item) => item.id === id);
    expect(goal).toBeDefined();
    read.mockReturnValue(false);
    expect(goal?.guide).toContain('focus "unlock.seal-actions"');
    return { goal, read };
  }

  it("guides creation only through a passkey", () => {
    const { goal, read } = creationGuide("gate.unlock");
    expect(goal?.guide).not.toMatch(/PIN|password/i);
    read.mockReturnValue(true);
    expect(goal?.guide).toContain(
      "Keep the selected method for this walkthrough.",
    );
    expect(goal?.guide).toContain(
      "Enter the password, PIN or recovery key for the selected option.",
    );
  });

  it("keeps the new-vault passkey step until the vault is open", () => {
    const { goal, read } = creationGuide("gate.unlock.passkey");
    expect(goal?.guide).toContain(
      "Select Create vault with passkey, then approve the prompt.",
    );
    expect(goal?.guide).toContain('wait state "vault.unlocked" is=true');
    read.mockReturnValue(true);
    expect(goal?.guide).toContain('focus "unlock.submit"');
    expect(goal?.guide).toContain("Select Unlock with passkey");
  });
});

describe("the written help for a gate", () => {
  it("names a tutorial only where one is written for a gate it applies to", () => {
    for (const topic of HELP_TOPICS) {
      if (topic.goal === null) continue;
      const goal = guideGoal(topic.goal);
      if (!goal?.routes.some((route) => GUIDE_OVERLAY_ROUTES.has(route)))
        continue;
      expect(
        topic.routes.some((scope) =>
          goal.routes.some(
            (route) => route === scope || route.startsWith(`${scope}/`),
          ),
        ),
        `${topic.id} names ${goal.id}, written for another screen`,
      ).toBe(true);
    }
  });
});

it.each([
  ["gate.features", "unlock.setup"],
  ["gate.setup.connectors", "setup.connectors"],
  ["gate.setup.keep", "setup.keep"],
  ["gate.setup.ways", "setup.ways"],
])("lets people skip the optional step in %s", (id, target) => {
  const guide = guideGoal(id)?.guide ?? "";
  expect(guide).toContain(`focus "${target}"`);
  expect(guide).not.toContain(`wait target "${target}"`);
});
