import * as fc from "fast-check";
import { expect, it } from "vitest";
import { SUPPORT_LIMITS, type SupportPageContext } from "./contract.js";
import { sanitizeSupportRequest } from "./egress.js";
import { fakeSupportPageContext } from "./fake.js";

const { maxTargets, maxGoals, maxRoutes } = SUPPORT_LIMITS;
function sanitize(lists: Partial<SupportPageContext>, question = "Help") {
  return sanitizeSupportRequest({
    question,
    history: [],
    context: { ...fakeSupportPageContext(), ...lists },
  }).context;
}

function routes(count: number, title: string) {
  return Array.from({ length: count }, (_, i) => ({
    id: `/route-${i}`,
    title,
  }));
}

it("caps each oversized context list at its egress budget", () => {
  const targets = Array.from({ length: maxTargets + 10 }, (_, i) => ({
    id: `target.n${i}`,
    description: "a control",
    role: "action" as const,
    mounted: true,
  }));
  const goals = Array.from({ length: maxGoals + 10 }, (_, i) => ({
    id: `goal.n${i}`,
    title: "a goal",
  }));
  const result = sanitize(
    { targets, goals, routes: routes(maxRoutes + 10, "a route") },
    "hello",
  );
  expect(result.targets).toHaveLength(maxTargets);
  expect(result.goals).toHaveLength(maxGoals);
  expect(result.routes).toHaveLength(maxRoutes);
  expect(result.routes.at(-1)?.id).toBe(`/route-${maxRoutes - 1}`);
});

it("keeps authored routes while bounding and validating route egress", () => {
  fc.assert(
    fc.property(fc.integer({ min: 0, max: 80 }), (count) => {
      const input = routes(count, "x".repeat(300));
      const result = sanitize({ routes: input }).routes;
      expect(result).toHaveLength(Math.min(count, maxRoutes));
      expect(result.every((route) => route.title.length === 240)).toBe(true);
      expect(result.map((route) => route.id)).toEqual(
        input.slice(0, maxRoutes).map((route) => route.id),
      );
    }),
  );
  const unexpectedRoute = {
    id: "/vault",
    title: "Vault",
    secret: "unexpected",
  };
  expect(() => sanitize({ routes: [unexpectedRoute] })).toThrow();
});
