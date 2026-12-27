import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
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

/**
 * The tutorials of the gates (ADR 0166). The registry cannot see a screen, so
 * it holds each tour to the one thing it can: a tour is offered at a route,
 * and every control it points at is declared for that route.
 */
let revoke = () => {};
beforeAll(() => {
  revoke = registerTutorialRealm();
});
afterAll(() => revoke());

const POINTING = /^(?:focus|hint|annotate|wait target) "([^"]+)"/;

function pointedAt(guide: string): string[] {
  return guide
    .split("\n")
    .flatMap((line) => POINTING.exec(line.trim())?.[1] ?? []);
}

describe("the gate tutorials", () => {
  it("are scoped to gates, and to nothing else", () => {
    for (const goal of GATE_GOALS) {
      expect(goal.routes.length, `${goal.id} has no scope`).toBeGreaterThan(0);
      for (const route of goal.routes) {
        expect(GUIDE_OVERLAY_ROUTES.has(route), `${goal.id}: ${route}`).toBe(
          true,
        );
      }
    }
  });

  it("are live in the registry under the ids they declare", () => {
    for (const goal of GATE_GOALS) {
      expect(guideGoal(goal.id), goal.id).not.toBeNull();
    }
  });

  it("never navigate: a gate has no section to move to", () => {
    for (const goal of GATE_GOALS) {
      expect(goal.guide, goal.id).not.toMatch(/^navigate /m);
    }
  });

  it("point only at controls declared for the screen they are offered on", () => {
    const targets = new Map(
      mergedGuideTargets().map((target) => [target.id, target]),
    );
    for (const goal of GATE_GOALS) {
      const pointed = pointedAt(goal.guide);
      for (const id of pointed) {
        const target = targets.get(id);
        expect(
          target,
          `${goal.id} points at ${id}, which is not declared`,
        ).toBeDefined();
        // The first-vault journey follows the person's choices across gates.
        const routes =
          goal.id === "gate.front-door"
            ? [
                "/unlock/door",
                "/setup/choose",
                "/unlock/signin",
                "/unlock/form",
                "/unlock/passkey",
              ]
            : goal.routes;
        if (goal.id === "gate.front-door") {
          expect(
            routes.some(
              (route) => target && scopeApplies(target.routes, route),
            ),
            id,
          ).toBe(true);
          continue;
        }
        for (const route of routes) {
          expect(
            target ? scopeApplies(target.routes, route) : false,
            `${goal.id} is offered at ${route}, where ${id} is not declared`,
          ).toBe(true);
        }
      }
    }
  });

  it("give an instruction in every tutorial", () => {
    for (const goal of GATE_GOALS) {
      expect(goal.guide, goal.id).toMatch(/^(say|focus|hint|annotate) "/m);
    }
  });

  it("describes the PIN already selected on the typed unlock form", () => {
    const known = vi
      .spyOn(state, "isKnownGuidePredicate")
      .mockReturnValue(true);
    const read = vi.spyOn(state, "readGuidePredicate");
    try {
      const goal = GATE_GOALS.find((item) => item.id === "gate.unlock");
      expect(goal).toBeDefined();
      read.mockReturnValue(false);
      expect(goal?.guide).toContain("Select PIN, then select Next.");
      expect(goal?.guide).toContain('focus "unlock.seal-pin-entry"');
      expect(goal?.guide).toContain('focus "unlock.seal-pin-confirm"');
      expect(goal?.guide).toContain('focus "unlock.seal"');
      read.mockReturnValue(true);
      expect(goal?.guide).toContain(
        "Keep the selected method for this walkthrough.",
      );
      expect(goal?.guide).toContain(
        "Enter the password, PIN or recovery key for the selected option.",
      );
    } finally {
      known.mockRestore();
      read.mockRestore();
    }
  });

  it("keeps the new-vault passkey step until the vault is open", () => {
    const known = vi
      .spyOn(state, "isKnownGuidePredicate")
      .mockReturnValue(true);
    const read = vi.spyOn(state, "readGuidePredicate");
    try {
      const goal = GATE_GOALS.find((item) => item.id === "gate.unlock.passkey");
      expect(goal).toBeDefined();
      read.mockReturnValue(false);
      expect(goal?.guide).toContain('focus "unlock.seal-actions"');
      expect(goal?.guide).toContain(
        "If it does not work, select PIN, or Use a password instead.",
      );
      expect(goal?.guide).toContain('wait state "vault.unlocked" is=true');
      read.mockReturnValue(true);
      expect(goal?.guide).toContain('focus "unlock.submit"');
      expect(goal?.guide).toContain("Select Unlock with passkey");
    } finally {
      known.mockRestore();
      read.mockRestore();
    }
  });
});

describe("the written help for a gate", () => {
  it("names a tutorial only where one is written for a gate it applies to", () => {
    for (const topic of HELP_TOPICS) {
      if (topic.goal === null) continue;
      const goal = guideGoal(topic.goal);
      if (!goal) continue;
      const names = goal.routes.some((route) =>
        GUIDE_OVERLAY_ROUTES.has(route),
      );
      if (!names) continue;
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

describe("first visit", () => {
  let revoke = () => {};
  beforeAll(() => {
    revoke = registerTutorialRealm();
  });
  afterAll(() => revoke());

  describe("first-visit tours", () => {
    it("names only tutorials that exist", () => {
      for (const [route, goals] of Object.entries(FIRST_VISIT_TOURS)) {
        for (const id of goals) {
          expect(guideGoal(id), `${route} names ${id}`).not.toBeNull();
        }
      }
    });

    it("names only tutorials that can start from their route", () => {
      for (const [route, goals] of Object.entries(FIRST_VISIT_TOURS)) {
        for (const id of goals) {
          const goal = guideGoal(id);
          if (goal === null) continue;
          expect(
            tutorialStartsFrom(goal, route),
            `${id} cannot start from ${route}`,
          ).toBe(true);
        }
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
        expect(offered.has(goal.id), `${goal.id} is offered nowhere`).toBe(
          true,
        );
      }
    });

    it("offers a tutorial only where it can start", () => {
      for (const route of mergedGuideRoutes()) {
        for (const id of firstVisitCandidates(route.id)) {
          const goal = guideGoal(id);
          if (goal === null) continue;
          // An inherited list may name a tour its parent starts and it cannot;
          // `firstVisitTour` skips those, so only a route's own are held here.
          if (!(route.id in FIRST_VISIT_TOURS)) continue;
          expect(
            tutorialStartsFrom(goal, route.id),
            `${id} cannot start from ${route.id}`,
          ).toBe(true);
        }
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

    it("skips a tour whose requirement does not hold", () => {
      const full = {
        holds: (predicate: string) => predicate !== "vault.empty",
      };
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
      const known = vi
        .spyOn(state, "isKnownGuidePredicate")
        .mockReturnValue(true);
      const read = vi.spyOn(state, "readGuidePredicate");
      try {
        // The create page's three steps plus the eight-step walk.
        read.mockReturnValue(true);
        const tour = firstVisitTour("/unlock/door", new Set());
        expect(tour?.goal.id).toBe("gate.front-door");
        expect(tour?.steps).toBe(9);
      } finally {
        known.mockRestore();
        read.mockRestore();
      }
    });
  });
});
