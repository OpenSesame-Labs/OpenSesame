import {
  readEditorPasswordCommitted,
  setEditorPasswordCommitted,
} from "@opensesame/app-core/tutorial/registry/state.js";
import {
  AUTHORED_GUIDE_LIMITS,
  type GuideProgram,
} from "@opensesame/guide-lang";
import type {
  GuideRuntime,
  GuideRuntimeObserver,
  GuideRuntimeSnapshot,
  GuideTourView,
} from "@opensesame/guide-runtime";
import { afterEach, expect, it } from "vitest";
import { runningTourPresentIndex, tourRunner } from "./tour-runner.js";

afterEach(() => {
  setEditorPasswordCommitted(false);
});

function runtime(): GuideRuntime {
  return {
    start: () =>
      Promise.resolve({ kind: "cancelled", goal: "none", reason: "user" }),
    restart: () => undefined,
    subscribe: () => () => undefined,
  } as unknown as GuideRuntime;
}

const program = { goal: "none", instructions: [] } as unknown as GuideProgram;

it("keeps password committed when a sibling engine starts a tour", async () => {
  const runnerA = tourRunner(runtime(), AUTHORED_GUIDE_LIMITS);
  const runnerB = tourRunner(runtime(), AUTHORED_GUIDE_LIMITS);
  const first = runnerA.runGuide(program, "authored");
  setEditorPasswordCommitted(true);
  const second = runnerB.runGuide(program, "authored");
  expect(readEditorPasswordCommitted()).toBe(true);
  await first;
  await second;
});

it("clears a committed password when a tour starts or restarts", async () => {
  const runner = tourRunner(runtime(), AUTHORED_GUIDE_LIMITS);
  setEditorPasswordCommitted(true);
  await runner.runGuide(program, "model");
  expect(readEditorPasswordCommitted()).toBe(false);

  setEditorPasswordCommitted(true);
  runner.restartGuide();
  expect(readEditorPasswordCommitted()).toBe(false);
});

it("ignores a stale start snapshot after a newer run publishes its cursor", async () => {
  const listeners = new Set<GuideRuntimeObserver>();
  const pending: Array<(value: unknown) => void> = [];
  const runtime = {
    start: () =>
      new Promise((resolve) => {
        pending.push(resolve);
      }),
    restart: () => undefined,
    subscribe(observer: GuideRuntimeObserver) {
      listeners.add(observer);
      return () => listeners.delete(observer);
    },
  } as unknown as GuideRuntime;
  const runner = tourRunner(runtime, AUTHORED_GUIDE_LIMITS);
  const first = runner.runGuide(program, "authored");
  const second = runner.runGuide(program, "authored");
  const tour = {
    step: 2,
    count: 3,
    kind: "point",
    message: "Name",
    target: "item.editor.name",
    side: null,
    action: false,
    degraded: false,
    canBack: true,
  } as GuideTourView;
  const publish = (runId: number, index: number, live: boolean): void => {
    const snapshot = {
      status: live ? "waiting" : "done",
      goal: "none",
      index,
      total: 3,
      runId,
      message: null,
      error: null,
      tour: live ? tour : null,
    } as GuideRuntimeSnapshot;
    for (const listener of listeners) listener.onSnapshot(snapshot);
  };
  publish(2, 4, true);
  expect(runningTourPresentIndex()).toBe(4);
  publish(1, 0, false);
  expect(runningTourPresentIndex()).toBe(4);

  const finishFirst = pending[0];
  const finishSecond = pending[1];
  if (!finishFirst || !finishSecond) throw new Error("fixture");
  finishFirst(undefined);
  await first;
  await Promise.resolve();
  expect(runningTourPresentIndex()).toBe(4);
  finishSecond(undefined);
  await second;
  await Promise.resolve();
  expect(runningTourPresentIndex()).toBeNull();
});
