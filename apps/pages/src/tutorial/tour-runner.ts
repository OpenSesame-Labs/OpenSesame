import { resetGuideTourState } from "@opensesame/app-core/tutorial/registry/state.js";
import type { GuideLimits, GuideProgram } from "@opensesame/guide-lang";
import type { GuideOutcome, GuideRuntime } from "@opensesame/guide-runtime";
import type { GuideOrigin } from "./engine.js";

/**
 * One engine's tour. The gate and the shell each build an engine, so each
 * has its own program and cursor. A shared pair would let an idle sibling
 * wipe the tour that is actually on screen.
 *
 * The runner is registered only while a guide is in flight. Two `runGuide`
 * calls can share one program object, so finish identifies its own call
 * rather than that object: the earlier promise must not clear the later cursor.
 */
type RunnerTour = {
  program: GuideProgram | null;
  /** Instruction index of the beat this runner is presenting, if it is. */
  presentIndex: number | null;
  /** Orders two tours that are both on a beat. The later snapshot wins. */
  shownAt: number;
};

const runners = new Set<RunnerTour>();
let shownClock = 0;

/** The runner whose beat is on screen, or the one that has started and not yet published. */
function runnerOnScreen(): RunnerTour | null {
  let newest: RunnerTour | null = null;
  let armed: RunnerTour | null = null;
  for (const runner of runners) {
    if (runner.program === null) continue;
    armed = runner;
    if (runner.presentIndex === null) continue;
    if (newest === null || runner.shownAt >= newest.shownAt) newest = runner;
  }
  return newest ?? armed;
}

/** The program the tour on screen is walking, so Next can focus the following field. */
export function runningTourProgram(): GuideProgram | null {
  return runnerOnScreen()?.program ?? null;
}

/**
 * The presenting instruction of the beat on screen. Target ids repeat across
 * a plan, so focus follows this cursor instead of searching for an id.
 */
export function runningTourPresentIndex(): number | null {
  return runnerOnScreen()?.presentIndex ?? null;
}

/**
 * The tour controls of an engine, over one runtime.
 *
 * Every guide the browser runs is a tour — a person walks it a step at a
 * time — and only its *origin* decides the budget it was compiled under: an
 * authored tutorial may be longer than a model's trajectory (ADR 0163). The
 * engine and every test engine take these four from here, so the pacing a
 * test observes is the pacing the app has.
 */
export function tourRunner(runtime: GuideRuntime, authored: GuideLimits) {
  const tour: RunnerTour = {
    program: null,
    presentIndex: null,
    shownAt: 0,
  };
  let runs = 0;
  let generation = 0;
  let unsubscribe: (() => void) | null = null;

  const retain = (): void => {
    runs += 1;
    if (runs !== 1) return;
    runners.add(tour);
    unsubscribe = runtime.subscribe({
      onSnapshot(snapshot) {
        if (!snapshot.tour) {
          tour.presentIndex = null;
          return;
        }
        tour.presentIndex = snapshot.index;
        shownClock += 1;
        tour.shownAt = shownClock;
      },
    });
  };

  const release = (run: number): void => {
    // A later runGuide owns the cursor, even when it was handed the same
    // program object. Only the call that is still current may clear it.
    if (run === generation) {
      tour.program = null;
      tour.presentIndex = null;
    }
    runs -= 1;
    if (runs > 0) return;
    runs = 0;
    unsubscribe?.();
    unsubscribe = null;
    runners.delete(tour);
  };

  return {
    runGuide(
      program: Parameters<GuideRuntime["start"]>[0],
      origin: GuideOrigin,
    ): Promise<GuideOutcome> {
      resetGuideTourState();
      retain();
      const run = ++generation;
      tour.program = program;
      tour.presentIndex = null;
      let outcome: Promise<GuideOutcome>;
      try {
        outcome = runtime.start(
          program,
          origin === "authored"
            ? { mode: "tour", limits: authored }
            : { mode: "tour" },
        );
      } catch (error) {
        release(run);
        throw error;
      }
      void outcome.finally(() => {
        release(run);
      });
      return outcome;
    },
    nextStep: () => runtime.next(),
    backStep: () => runtime.back(),
    restartGuide: () => {
      resetGuideTourState();
      runtime.restart();
    },
  };
}
