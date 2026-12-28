/** @vitest-environment jsdom */

import { AUTHORED_GUIDE_LIMITS, compileGuide } from "@opensesame/guide-lang";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { tutorialLibrary } from "./areas.js";
import { describeGuideGoals, guideGoal, guideGoalIds } from "./goals.js";
import { registerTutorialRealm } from "./optional-tutorials.test-support.js";
import { registerGuidePredicates } from "./predicates.js";
import { mergedGuideRoutes } from "./routes.js";
import { guidePredicateIds } from "./state.js";
import { guideTargetIds } from "./targets.js";

/**
 * The Access, Connections and Identity tours that teach a control by name
 * (ADR 0163 §6): every one points, none acts, and a tour whose controls are
 * drawn only in one state is offered only in that state.
 */
let revokeRealm = () => {};
beforeAll(() => {
  registerGuidePredicates();
  revokeRealm = registerTutorialRealm();
});
afterAll(() => revokeRealm());

const TOURS = {
  "access.review": ["access.grants", "access.resources", "access.policies"],
  "access.requests.hosted": ["access.relay"],
  "connection.review": [
    "connections.reload",
    "connections.provider-picker",
    "connections.catalog",
    "connections.back",
  ],
  "connection.revoke": ["connections.connected"],
  "connection.revoke.confirm": [
    "connections.authorize",
    "connections.revoke",
    "connections.back",
  ],
  "connection.attention": ["connections.attention"],
  "identity.applications.manage": ["identity.service-accounts"],
  "identity.organizations.review": ["identity.organization"],
} as const;

describe("the Access, Connections and Identity tours", () => {
  it("compile under the tour budget and teach the controls they name", () => {
    const vocabulary = {
      goals: guideGoalIds(),
      targets: guideTargetIds(),
      routes: mergedGuideRoutes().map((route) => route.id),
      predicates: guidePredicateIds(),
    };
    for (const [id, controls] of Object.entries(TOURS)) {
      const goal = guideGoal(id);
      expect(goal, id).not.toBeNull();
      const compiled = compileGuide(
        goal?.guide ?? "",
        vocabulary,
        AUTHORED_GUIDE_LIMITS,
      );
      expect(compiled.ok, id).toBe(true);
      for (const control of controls) {
        expect(goal?.guide, `${id} -> ${control}`).toMatch(
          new RegExp(`(?:focus|wait target) "${control}"`),
        );
      }
    }
  });

  it("only point: no step clicks, submits or sets anything", () => {
    for (const id of Object.keys(TOURS)) {
      expect(guideGoal(id)?.guide, id).not.toMatch(
        /^(click|type|submit|fetch|call)\b/m,
      );
    }
  });

  it("opens Identity shares before pointing at its add key", () => {
    const guide = guideGoal("access.grant")?.guide ?? "";
    expect(guide).toContain('navigate "/access/shares"');
    expect(guide.indexOf('wait route "/access/shares"')).toBeLessThan(
      guide.indexOf('focus "access.grant-access"'),
    );
    expect(
      mergedGuideRoutes().some((route) => route.id === "/access/shares"),
    ).toBe(true);
  });

  it("keeps the Access navigation tree visible while teaching its branches", () => {
    const guide = guideGoal("access.review")?.guide ?? "";
    expect(guide).not.toContain('navigate "/access/resources"');
    expect(guide).not.toContain('navigate "/access/policies"');
    expect(guide).toContain('navigate "/access"');
  });

  it("stay out of the model's goal list, which has a budget", () => {
    const offered = describeGuideGoals("/access").map((goal) => goal.id);
    for (const id of Object.keys(TOURS)) {
      expect(guideGoal(id)?.libraryOnly, id).toBe(true);
      expect(offered).not.toContain(id);
    }
  });

  it("keeps provider controls out of the connection list lesson", () => {
    const list = guideGoal("connection.revoke")?.guide;
    expect(list).toContain("Remove connection");
    expect(list).not.toContain('focus "connections.revoke"');
    const ids = (ready: boolean) =>
      tutorialLibrary("/connections", {
        holds: (id) => id !== "connections.can-revoke" || ready,
      }).flatMap((group) => group.tutorials.map(({ goal }) => goal.id));
    expect(ids(false)).not.toContain("connection.revoke.confirm");
    expect(ids(true)).toContain("connection.revoke.confirm");
  });

  it("offer the revoke and repair tours only while a connection is on the page", () => {
    const ids = (holds: (predicate: string) => boolean) =>
      tutorialLibrary("/connections", { holds }).flatMap((group) =>
        group.tutorials.map((entry) => entry.goal.id),
      );
    for (const tour of ["connection.revoke", "connection.repair"]) {
      expect(ids((p) => p !== "connections.any")).not.toContain(tour);
      expect(ids(() => true)).toContain(tour);
    }
  });

  it("asks for the bell in the bottom bar tour, which every vault has", () => {
    const waits =
      guideGoal("shell.statusline")?.guide.match(/^wait target .*/gm);
    expect(waits).toEqual([
      'wait target "shell.notifications" event=activate timeout=60000',
    ]);
  });

  it("offers the attention tour only when its panel is present", () => {
    const ids = (holds: (predicate: string) => boolean) =>
      tutorialLibrary("/connections", { holds }).flatMap((group) =>
        group.tutorials.map((entry) => entry.goal.id),
      );
    expect(ids((p) => p !== "connections.needs-attention")).not.toContain(
      "connection.attention",
    );
    expect(ids(() => true)).toContain("connection.attention");
  });

  it("offer the hosted requests tour only where an Identity API address is set", () => {
    const ids = (holds: (predicate: string) => boolean) =>
      tutorialLibrary("/access", { holds }).flatMap((group) =>
        group.tutorials.map((entry) => entry.goal.id),
      );
    expect(ids((p) => p !== "signin-service.configured")).not.toContain(
      "access.requests.hosted",
    );
    expect(ids(() => true)).toContain("access.requests.hosted");
  });
});
