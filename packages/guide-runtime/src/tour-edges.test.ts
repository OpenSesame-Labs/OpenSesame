import type {
  GuideGoalId,
  GuideInstruction,
  GuideProgram,
  GuideRouteId,
  GuideTargetId,
  GuideWaitEvent,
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

const end: GuideInstruction = { kind: "end" };
const focus = (message: string, target = "vault.create"): GuideInstruction => ({
  kind: "focus",
  target,
  message,
  side: null,
});
const wait = (
  event: GuideWaitEvent,
  target = "vault.create",
): GuideInstruction => ({
  kind: "wait",
  subject: "target",
  target,
  event,
  timeoutMs: 30_000,
});
const success = (message: string): GuideInstruction => ({
  kind: "success",
  message,
});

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
  const settle = () => clock.advance(0);
  const ports = { clock, renderer, routes, runtime, state, targets };
  const tour = () => runtime.snapshot().tour;
  function move(command: "next" | "back") {
    runtime[command]();
    return settle();
  }
  async function start(...instructions: GuideInstruction[]) {
    const outcome = runtime.start(program(instructions), { mode: "tour" });
    await settle();
    return { outcome };
  }
  return { ...ports, settle, tour, start, move };
}

describe("tour mode edges", () => {
  async function appearAndGoBack(
    first: string,
    second: string,
    nextTarget: GuideTargetId,
    initiallyHidden: boolean,
  ) {
    const offscreen = initiallyHidden ? ["vault.export"] : [];
    const h = harness(["vault.create"], offscreen);
    await h.start(
      focus(first),
      wait("appear", "vault.export"),
      focus(second, nextTarget),
      success("Done."),
      end,
    );
    h.targets.appear("vault.export");
    await h.settle();
    expect(h.tour()?.step).toBe(2);
    if (!initiallyHidden) offscreen.push("vault.export");
    await h.move("back");
    expect(h.tour()).toMatchObject({ step: 1, action: false });
    await h.move("next");
    expect(h.tour()?.step).toBe(2);
    return h;
  }

  it("keeps Back on the prior step when the next target is mounted offscreen", async () => {
    const h = await appearAndGoBack(
      "Open the next control.",
      "Use the next control.",
      "vault.export",
      true,
    );
    await h.move("back");
    h.targets.disappear("vault.export");
    await h.settle();
    expect(h.tour()).toMatchObject({ step: 1, action: true });
    h.targets.appear("vault.export");
    await h.settle();
    expect(h.tour()?.step).toBe(2);
  });

  it("holds a completed appearance wait on Back when its target is offscreen", async () => {
    await appearAndGoBack(
      "Open the options.",
      "Review the options.",
      "vault.create",
      false,
    );
  });

  it("rechecks a satisfied action if it becomes unsatisfied while the step is open", async () => {
    const h = harness(["vault.create"]);
    await h.start(
      focus("Turn the option off."),
      wait("disappear", "vault.export"),
      success("Off."),
      end,
    );
    expect(h.tour()).toMatchObject({ step: 1, action: false });
    h.targets.appear("vault.export");
    await h.move("next");
    expect(h.tour()).toMatchObject({ step: 1, action: true });
    h.targets.disappear("vault.export");
    await h.settle();
    expect(h.tour()?.kind).toBe("close");
  });

  it("enables Next only while the field is ready, including on Back", async () => {
    const h = harness(["vault.create"]);
    await h.start(
      focus("Enter a name."),
      wait("ready"),
      { kind: "say", message: "Continue." },
      end,
    );
    await h.move("next");
    expect(h.tour()).toMatchObject({ step: 1, action: true });
    h.targets.setReady("vault.create", true);
    await h.settle();
    expect(h.tour()).toMatchObject({ step: 1, action: false });
    h.targets.setReady("vault.create", false);
    await h.move("next");
    expect(h.tour()).toMatchObject({ step: 1, action: true });
    h.targets.setReady("vault.create", true);
    await h.settle();
    await h.move("next");
    expect(h.tour()?.step).toBe(2);
    await h.move("back");
    expect(h.tour()).toMatchObject({ step: 1, action: false });
    h.runtime.cancel("user");
  });

  it("tracks completion while the highlighted control is missing", async () => {
    const h = harness();
    await h.start(
      focus("Unlock."),
      {
        kind: "wait",
        subject: "state",
        predicate: "vault.unlocked",
        expected: true,
        timeoutMs: 30_000,
      },
      success("Done."),
    );
    await h.move("next");
    h.targets.disappear("vault.create");
    await h.move("back");
    await h.clock.advance(TOUR_APPEAR_GRACE_MS);
    expect(h.tour()).toMatchObject({ step: 1, degraded: true, action: false });
    h.state.set("vault.unlocked", false);
    await h.settle();
    expect(h.tour()?.action).toBe(true);
    await h.move("next");
    expect(h.tour()?.step).toBe(1);
    h.state.set("vault.unlocked", true);
    await h.settle();
    expect(h.tour()?.kind).toBe("close");
  });

  it("relights a missing control and waits for its required action", async () => {
    const h = harness([]);
    await h.start(focus("Create."), wait("activate"), success("Created."), end);
    await h.clock.advance(TOUR_APPEAR_GRACE_MS);
    expect(h.tour()).toMatchObject({ step: 1, degraded: true, action: true });
    h.targets.appear("vault.create");
    await h.settle();
    expect(h.tour()).toMatchObject({ step: 1, degraded: false, action: true });
    expect(h.renderer.renderCalls().map((call) => call.kind)).toContain(
      "focus",
    );
    h.targets.activate("vault.create");
    await h.settle();
    expect(h.tour()?.kind).toBe("close");
  });

  it("does not skip a step when Next arrives while its control is awaited", async () => {
    const h = harness([]);
    await h.start(...POINTING);
    await h.move("next");
    expect(h.tour()?.step).toBe(2);
    await h.move("next");
    expect(h.runtime.snapshot().status).toBe("running");
    await h.clock.advance(TOUR_APPEAR_GRACE_MS);
    expect(h.tour()).toMatchObject({ step: 2, degraded: true });
    expect(h.runtime.snapshot().status).toBe("waiting");
  });

  it("still lets Back leave a step that is awaiting its control", async () => {
    const h = harness([]);
    await h.start(...POINTING);
    await h.move("next");
    await h.move("back");
    expect(h.tour()?.step).toBe(1);
  });

  it("runs the trailing preamble of a synthetic close", async () => {
    const h = harness();
    const { outcome } = await h.start(
      { kind: "say", message: "One." },
      { kind: "navigate", route: "/settings" },
      end,
    );
    expect(h.routes.current()).toBe("/vault");
    await h.move("next");
    expect(h.routes.current()).toBe("/settings");
    h.runtime.next();
    await expect(outcome).resolves.toMatchObject({ kind: "completed" });
  });

  it("waits through the trailing wait of a synthetic close", async () => {
    const h = harness();
    await h.start(
      { kind: "navigate", route: "/settings" },
      { kind: "wait", subject: "route", route: "/settings", timeoutMs: 15_000 },
      end,
    );
    expect(h.routes.current()).toBe("/settings");
    expect(h.runtime.snapshot().status).toBe("waiting");
  });
});
