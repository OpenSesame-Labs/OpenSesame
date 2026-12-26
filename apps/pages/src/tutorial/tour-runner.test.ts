import {
  readEditorPasswordCommitted,
  setEditorPasswordCommitted,
} from "@opensesame/app-core/tutorial/registry/state.js";
import {
  AUTHORED_GUIDE_LIMITS,
  type GuideProgram,
} from "@opensesame/guide-lang";
import type {
  GuideOutcome,
  GuideRuntime,
  GuideRuntimeObserver,
  GuideRuntimeSnapshot,
  GuideTourView,
} from "@opensesame/guide-runtime";
import { afterEach, expect, it } from "vitest";
import {
  runningTourPresentIndex,
  runningTourProgram,
  tourRunner,
} from "./tour-runner.js";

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

/** An engine whose snapshots are published by hand, one listener set per engine. */
function manualRuntime(): {
  readonly runtime: GuideRuntime;
  readonly publish: (index: number | null) => void;
  /** Settle every run this engine started, so none outlives the test. */
  readonly finish: () => Promise<void>;
} {
  const listeners = new Set<GuideRuntimeObserver>();
  const pending: Array<(outcome: GuideOutcome) => void> = [];
  let runId = 0;
  return {
    runtime: {
      start: () =>
        new Promise<GuideOutcome>((resolve) => {
          pending.push(resolve);
        }),
      restart: () => undefined,
      subscribe(observer: GuideRuntimeObserver) {
        listeners.add(observer);
        return () => listeners.delete(observer);
      },
    } as unknown as GuideRuntime,
    async finish() {
      for (const resolve of pending.splice(0)) {
        resolve({ kind: "cancelled", goal: "none", reason: "user" });
      }
      await Promise.resolve();
    },
    publish(index: number | null) {
      runId += 1;
      const snapshot = {
        status: index === null ? "idle" : "waiting",
        goal: index === null ? null : "vault.item.first",
        index: index ?? 0,
        total: 3,
        runId,
        message: null,
        error: null,
        tour:
          index === null
            ? null
            : ({
                step: 1,
                count: 3,
                kind: "point",
                message: "Name",
                target: "item.editor.name",
                side: null,
                action: false,
                degraded: false,
                canBack: true,
              } as GuideTourView),
      } as GuideRuntimeSnapshot;
      for (const listener of listeners) listener.onSnapshot(snapshot);
    },
  };
}

const program = (goal: string): GuideProgram =>
  ({ goal, instructions: [] }) as unknown as GuideProgram;

it("gives the screen to a sibling's start at once, aiming nothing until its beat arrives", async () => {
  const gate = manualRuntime();
  const shell = manualRuntime();
  try {
    tourRunner(gate.runtime, AUTHORED_GUIDE_LIMITS).runGuide(
      program("gate.front-door"),
      "authored",
    );
    gate.publish(4);
    expect(runningTourProgram()?.goal).toBe("gate.front-door");
    expect(runningTourPresentIndex()).toBe(4);

    // The shell starts. Until it publishes, the gate's older beat is not the
    // cursor: a press on it must not aim at either tour's next field.
    tourRunner(shell.runtime, AUTHORED_GUIDE_LIMITS).runGuide(
      program("gate.unlock.idle"),
      "authored",
    );
    expect(runningTourProgram()).toBeNull();
    expect(runningTourPresentIndex()).toBeNull();

    // A start that goes idle is not on screen; the gate's beat is again.
    shell.publish(null);
    expect(runningTourProgram()?.goal).toBe("gate.front-door");
    expect(runningTourPresentIndex()).toBe(4);

    // A start that presents owns the screen, latest start first.
    shell.publish(1);
    expect(runningTourProgram()?.goal).toBe("gate.unlock.idle");
    expect(runningTourPresentIndex()).toBe(1);
  } finally {
    await gate.finish();
    await shell.finish();
  }
  expect(runningTourProgram()).toBeNull();
});

it("picks the latest of two waiting starts, whichever the set yields first", async () => {
  const first = manualRuntime();
  const second = manualRuntime();
  try {
    tourRunner(first.runtime, AUTHORED_GUIDE_LIMITS).runGuide(
      program("first"),
      "authored",
    );
    tourRunner(second.runtime, AUTHORED_GUIDE_LIMITS).runGuide(
      program("second"),
      "authored",
    );
    expect(runningTourProgram()).toBeNull();
    // The earlier start presents first; the later one still owns the screen.
    first.publish(2);
    expect(runningTourProgram()).toBeNull();
    second.publish(0);
    expect(runningTourProgram()?.goal).toBe("second");
    expect(runningTourPresentIndex()).toBe(0);
    first.publish(3);
    expect(runningTourProgram()?.goal).toBe("second");
    expect(runningTourPresentIndex()).toBe(0);
  } finally {
    await first.finish();
    await second.finish();
  }
  expect(runningTourProgram()).toBeNull();
});

it("clears a committed password when a tour starts or restarts", async () => {
  const runner = tourRunner(runtime(), AUTHORED_GUIDE_LIMITS);
  setEditorPasswordCommitted(true);
  await runner.runGuide(program("none"), "model");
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
  const first = runner.runGuide(program("none"), "authored");
  const second = runner.runGuide(program("none"), "authored");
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
