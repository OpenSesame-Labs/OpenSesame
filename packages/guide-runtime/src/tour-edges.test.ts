import type {
  GuideGoalId,
  GuideInstruction,
  GuideProgram,
  GuideRouteId,
  GuideTargetId,
} from "@opensesame/guide-lang";
import { GUIDE_LANG_VERSION } from "@opensesame/guide-lang";
import { describe, expect, it } from "vitest";

import { createTestClock } from "./clock.js";
import {
  createFakeRoutes,
  createFakeState,
  createFakeTargets,
  createRecordingRenderer,
} from "./fakes.js";
import { createGuideRuntime } from "./runtime.js";
import { TOUR_APPEAR_GRACE_MS } from "./tour.js";

const TARGETS: readonly GuideTargetId[] = ["vault.create", "vault.export"];
const ROUTES: readonly GuideRouteId[] = ["/vault", "/settings"];
const GOAL: GuideGoalId = "vault.item.create";

function program(instructions: readonly GuideInstruction[]): GuideProgram {
  return { version: GUIDE_LANG_VERSION, goal: GOAL, instructions };
}

const POINTING: readonly GuideInstruction[] = [
  { kind: "say", message: "Items are sealed on this device." },
  {
    kind: "focus",
    target: "vault.create",
    message: "This opens the editor.",
    side: "bottom",
  },
  { kind: "success", message: "That is the tour." },
  { kind: "end" },
];

function harness(
  mounted: readonly GuideTargetId[] = TARGETS,
  offscreen: readonly GuideTargetId[] = [],
) {
  const clock = createTestClock();
  const routes = createFakeRoutes(ROUTES, "/vault");
  const targets = createFakeTargets(TARGETS, mounted);
  const renderer = createRecordingRenderer();
  const state = createFakeState([["vault.unlocked", true]]);
  const runtime = createGuideRuntime({
    renderer,
    targets: {
      ...targets,
      isVisible: (target) =>
        !offscreen.includes(target) && targets.isVisible(target),
    },
    routes,
    state,
    clock,
  });
  const settle = async () => {
    await clock.advance(0);
  };
  return { clock, renderer, routes, runtime, settle, state, targets };
}

describe("tour mode edges", () => {
  it("keeps Back on the prior step when the next target is mounted offscreen", async () => {
    const h = harness(["vault.create"], ["vault.export"]);
    void h.runtime.start(
      program([
        {
          kind: "focus",
          target: "vault.create",
          message: "Open the next control.",
          side: null,
        },
        {
          kind: "wait",
          subject: "target",
          target: "vault.export",
          event: "appear",
          timeoutMs: 30000,
        },
        {
          kind: "focus",
          target: "vault.export",
          message: "Use the next control.",
          side: null,
        },
        { kind: "success", message: "Done." },
        { kind: "end" },
      ]),
      { mode: "tour" },
    );
    await h.settle();
    h.targets.appear("vault.export");
    await h.settle();
    expect(h.runtime.snapshot().tour?.step).toBe(2);

    h.runtime.back();
    await h.settle();
    expect(h.runtime.snapshot().tour).toMatchObject({ step: 1, action: false });
    h.runtime.next();
    await h.settle();
    expect(h.runtime.snapshot().tour?.step).toBe(2);

    h.runtime.back();
    await h.settle();
    h.targets.disappear("vault.export");
    await h.settle();
    expect(h.runtime.snapshot().tour).toMatchObject({ step: 1, action: true });
    h.targets.appear("vault.export");
    await h.settle();
    expect(h.runtime.snapshot().tour?.step).toBe(2);
  });

  it("holds a completed appearance wait on Back when its target is offscreen", async () => {
    const offscreen: GuideTargetId[] = [];
    const h = harness(["vault.create"], offscreen);
    void h.runtime.start(
      program([
        {
          kind: "focus",
          target: "vault.create",
          message: "Open the options.",
          side: null,
        },
        {
          kind: "wait",
          subject: "target",
          target: "vault.export",
          event: "appear",
          timeoutMs: 30000,
        },
        {
          kind: "focus",
          target: "vault.create",
          message: "Review the options.",
          side: null,
        },
        { kind: "success", message: "Done." },
        { kind: "end" },
      ]),
      { mode: "tour" },
    );
    await h.settle();
    h.targets.appear("vault.export");
    await h.settle();
    expect(h.runtime.snapshot().tour?.step).toBe(2);
    offscreen.push("vault.export");
    h.runtime.back();
    await h.settle();
    expect(h.runtime.snapshot().tour).toMatchObject({ step: 1, action: false });
    h.runtime.next();
    await h.settle();
    expect(h.runtime.snapshot().tour?.step).toBe(2);
  });

  it("rechecks a satisfied action if it becomes unsatisfied while the step is open", async () => {
    const h = harness(["vault.create"]);
    void h.runtime.start(
      program([
        {
          kind: "focus",
          target: "vault.create",
          message: "Turn the option off.",
          side: null,
        },
        {
          kind: "wait",
          subject: "target",
          target: "vault.export",
          event: "disappear",
          timeoutMs: 30000,
        },
        { kind: "success", message: "Off." },
        { kind: "end" },
      ]),
      { mode: "tour" },
    );
    await h.settle();
    expect(h.runtime.snapshot().tour).toMatchObject({ step: 1, action: false });
    h.targets.appear("vault.export");
    h.runtime.next();
    await h.settle();
    expect(h.runtime.snapshot().tour).toMatchObject({ step: 1, action: true });
    h.targets.disappear("vault.export");
    await h.settle();
    expect(h.runtime.snapshot().tour?.kind).toBe("close");
  });

  it("enables Next only while the field is ready, including on Back", async () => {
    const h = harness(["vault.create"]);
    void h.runtime.start(
      program([
        {
          kind: "focus",
          target: "vault.create",
          message: "Enter a name.",
          side: null,
        },
        {
          kind: "wait",
          subject: "target",
          target: "vault.create",
          event: "ready",
          timeoutMs: 30000,
        },
        { kind: "say", message: "Continue." },
        { kind: "end" },
      ]),
      { mode: "tour" },
    );
    await h.settle();
    h.runtime.next();
    await h.settle();
    expect(h.runtime.snapshot().tour).toMatchObject({ step: 1, action: true });
    h.targets.setReady("vault.create", true);
    await h.settle();
    expect(h.runtime.snapshot().tour).toMatchObject({ step: 1, action: false });
    h.targets.setReady("vault.create", false);
    h.runtime.next();
    await h.settle();
    expect(h.runtime.snapshot().tour).toMatchObject({ step: 1, action: true });
    h.targets.setReady("vault.create", true);
    await h.settle();
    h.runtime.next();
    await h.settle();
    expect(h.runtime.snapshot().tour?.step).toBe(2);
    h.runtime.back();
    await h.settle();
    expect(h.runtime.snapshot().tour).toMatchObject({ step: 1, action: false });
    h.runtime.cancel("user");
  });

  it("tracks completion while the highlighted control is missing", async () => {
    const h = harness();
    void h.runtime.start(
      program([
        {
          kind: "focus",
          target: "vault.create",
          message: "Unlock.",
          side: null,
        },
        {
          kind: "wait",
          subject: "state",
          predicate: "vault.unlocked",
          expected: true,
          timeoutMs: 30000,
        },
        { kind: "success", message: "Done." },
      ]),
      { mode: "tour" },
    );
    await h.settle();
    h.runtime.next();
    await h.settle();
    h.targets.disappear("vault.create");
    h.runtime.back();
    await h.settle();
    await h.clock.advance(TOUR_APPEAR_GRACE_MS);
    expect(h.runtime.snapshot().tour).toMatchObject({
      step: 1,
      degraded: true,
      action: false,
    });
    h.state.set("vault.unlocked", false);
    await h.settle();
    expect(h.runtime.snapshot().tour?.action).toBe(true);
    h.runtime.next();
    await h.settle();
    expect(h.runtime.snapshot().tour?.step).toBe(1);
    h.state.set("vault.unlocked", true);
    await h.settle();
    expect(h.runtime.snapshot().tour?.kind).toBe("close");
  });

  it("relights a missing control and waits for its required action", async () => {
    const h = harness([]);
    void h.runtime.start(
      program([
        {
          kind: "focus",
          target: "vault.create",
          message: "Create.",
          side: null,
        },
        {
          kind: "wait",
          subject: "target",
          target: "vault.create",
          event: "activate",
          timeoutMs: 30000,
        },
        { kind: "success", message: "Created." },
        { kind: "end" },
      ]),
      { mode: "tour" },
    );
    await h.settle();
    await h.clock.advance(TOUR_APPEAR_GRACE_MS);
    expect(h.runtime.snapshot().tour).toMatchObject({
      step: 1,
      degraded: true,
      action: true,
    });
    h.targets.appear("vault.create");
    await h.settle();
    expect(h.runtime.snapshot().tour).toMatchObject({
      step: 1,
      degraded: false,
      action: true,
    });
    expect(h.renderer.renderCalls().some((call) => call.kind === "focus")).toBe(
      true,
    );
    h.targets.activate("vault.create");
    await h.settle();
    expect(h.runtime.snapshot().tour?.kind).toBe("close");
  });

  it("does not skip a step when Next arrives while its control is awaited", async () => {
    const h = harness([]);
    void h.runtime.start(program(POINTING), { mode: "tour" });
    await h.settle();
    h.runtime.next();
    await h.settle();
    expect(h.runtime.snapshot().tour?.step).toBe(2);
    h.runtime.next();
    await h.settle();
    expect(h.runtime.snapshot().status).toBe("running");
    await h.clock.advance(TOUR_APPEAR_GRACE_MS);
    expect(h.runtime.snapshot().tour).toMatchObject({
      step: 2,
      degraded: true,
    });
    expect(h.runtime.snapshot().status).toBe("waiting");
  });

  it("still lets Back leave a step that is awaiting its control", async () => {
    const h = harness([]);
    void h.runtime.start(program(POINTING), { mode: "tour" });
    await h.settle();
    h.runtime.next();
    await h.settle();
    h.runtime.back();
    await h.settle();
    expect(h.runtime.snapshot().tour?.step).toBe(1);
  });

  it("runs the trailing preamble of a synthetic close", async () => {
    const h = harness();
    const outcome = h.runtime.start(
      program([
        { kind: "say", message: "One." },
        { kind: "navigate", route: "/settings" },
        { kind: "end" },
      ]),
      { mode: "tour" },
    );
    await h.settle();
    expect(h.routes.current()).toBe("/vault");
    h.runtime.next();
    await h.settle();
    expect(h.routes.current()).toBe("/settings");
    h.runtime.next();
    await expect(outcome).resolves.toMatchObject({ kind: "completed" });
  });

  it("waits through the trailing wait of a synthetic close", async () => {
    const h = harness();
    void h.runtime.start(
      program([
        { kind: "navigate", route: "/settings" },
        {
          kind: "wait",
          subject: "route",
          route: "/settings",
          timeoutMs: 15_000,
        },
        { kind: "end" },
      ]),
      { mode: "tour" },
    );
    await h.settle();
    expect(h.routes.current()).toBe("/settings");
    expect(h.runtime.snapshot().status).toBe("waiting");
  });
});
