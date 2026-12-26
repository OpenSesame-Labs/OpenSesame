import { resetGuideTourState } from "@opensesame/app-core/tutorial/registry/state.js";
import type { GuideLimits, GuideProgram } from "@opensesame/guide-lang";
import type {
  GuideOutcome,
  GuideRuntime,
  GuideRuntimeSnapshot,
} from "@opensesame/guide-runtime";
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
  /**
   * Order of the latest start on this runner. Of the runners in flight, the
   * latest start owns the screen: an older sibling's beat is never the cursor.
   */
  startedAt: number;
  /**
   * The latest start has published no snapshot yet. It owns the screen with
   * no beat to show, so nothing is aimed anywhere until its beat arrives. A
   * first snapshot without a tour (a start that was refused, or went idle)
   * ends that and yields to a sibling that is presenting.
   */
  awaiting: boolean;
};

const runners = new Set<RunnerTour>();
let startClock = 0;

/**
 * The runner whose tour is on screen: the latest start among those presenting
 * a beat or still waiting to publish their first snapshot. The order of the
 * Set never decides between two.
 */
function runnerOnScreen(): RunnerTour | null {
  let onScreen: RunnerTour | null = null;
  for (const runner of runners) {
    if (runner.program === null) continue;
    if (runner.presentIndex === null && !runner.awaiting) continue;
    if (onScreen === null || runner.startedAt > onScreen.startedAt) {
      onScreen = runner;
    }
  }
  return onScreen;
}

/**
 * The program the tour on screen is walking, so Next can focus the following
 * field. Null until that tour's own beat is published: a start still on its
 * way must not aim a press at its sibling's steps.
 */
export function runningTourProgram(): GuideProgram | null {
  const runner = runnerOnScreen();
  if (runner === null || runner.presentIndex === null) return null;
  return runner.program;
}

/**
 * The presenting instruction of the beat on screen. Target ids repeat across
 * a plan, so focus follows this cursor instead of searching for an id.
 */
export function runningTourPresentIndex(): number | null {
  return runnerOnScreen()?.presentIndex ?? null;
}

/** Which of a runtime's snapshots may move one runner's cursor. */
type Acceptance = {
  /** Snapshots below this runId belong to a start() the runner already replaced. */
  minRunId: number;
  /** The runId whose beat is on screen, once a snapshot with a tour was accepted. */
  acceptedRunId: number | null;
  /** The run, by the runner's own count, that owns `acceptedRunId`. */
  acceptedGeneration: number;
};

function acceptSnapshot(
  tour: RunnerTour,
  acceptance: Acceptance,
  snapshot: GuideRuntimeSnapshot,
  generation: number,
): void {
  // A stale start() still publishes its own done snapshot, with an older
  // runId. That must not null the cursor of the run now showing.
  if (snapshot.runId < acceptance.minRunId) return;
  // The latest start has published. With a tour it presents its beat;
  // without one it is not on screen and yields to a presenting sibling.
  tour.awaiting = false;
  if (!snapshot.tour) {
    if (
      acceptance.acceptedRunId === null ||
      snapshot.runId !== acceptance.acceptedRunId ||
      acceptance.acceptedGeneration !== generation
    ) {
      return;
    }
    tour.presentIndex = null;
    return;
  }
  acceptance.acceptedRunId = snapshot.runId;
  acceptance.acceptedGeneration = generation;
  acceptance.minRunId = Math.max(acceptance.minRunId, snapshot.runId);
  tour.presentIndex = snapshot.index;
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
    startedAt: 0,
    awaiting: false,
  };
  let runs = 0;
  let generation = 0;
  let unsubscribe: (() => void) | null = null;
  const acceptance: Acceptance = {
    minRunId: 0,
    acceptedRunId: null,
    acceptedGeneration: 0,
  };

  const retain = (): void => {
    runs += 1;
    if (runs !== 1) return;
    runners.add(tour);
    unsubscribe = runtime.subscribe({
      onSnapshot: (snapshot) =>
        acceptSnapshot(tour, acceptance, snapshot, generation),
    });
  };

  const release = (run: number): void => {
    // A later runGuide owns the cursor, even when it was handed the same
    // program object. Only the call that is still current may clear it.
    if (run === generation) {
      tour.program = null;
      tour.presentIndex = null;
      tour.awaiting = false;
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
      tour.awaiting = true;
      tour.startedAt = ++startClock;
      // The next snapshot that may move the cursor is this start's. Anything
      // already published under the run we adopted is the one being replaced.
      if (acceptance.acceptedRunId !== null) {
        acceptance.minRunId = acceptance.acceptedRunId + 1;
      }
      acceptance.acceptedGeneration = generation;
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
