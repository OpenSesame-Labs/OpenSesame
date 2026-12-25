import type { GuideLimits, GuideProgram } from "@opensesame/guide-lang";
import type { GuideOutcome, GuideRuntime } from "@opensesame/guide-runtime";
import type { GuideOrigin } from "./engine.js";

let runningProgram: GuideProgram | null = null;
/** Instruction index of the beat the live tour is presenting, when one is. */
let runningPresentIndex: number | null = null;

/** The program the live tour is walking, so Next can focus the following field. */
export function runningTourProgram(): GuideProgram | null {
  return runningProgram;
}

/**
 * The presenting instruction of the beat on screen. Target ids repeat across
 * a plan, so focus follows this cursor instead of searching for an id.
 */
export function runningTourPresentIndex(): number | null {
  return runningPresentIndex;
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
  runtime.subscribe({
    onSnapshot(snapshot) {
      runningPresentIndex = snapshot.tour ? snapshot.index : null;
    },
  });
  return {
    runGuide(
      program: Parameters<GuideRuntime["start"]>[0],
      origin: GuideOrigin,
    ): Promise<GuideOutcome> {
      runningProgram = program;
      runningPresentIndex = null;
      const outcome = runtime.start(
        program,
        origin === "authored"
          ? { mode: "tour", limits: authored }
          : { mode: "tour" },
      );
      void outcome.finally(() => {
        if (runningProgram !== program) return;
        runningProgram = null;
        runningPresentIndex = null;
      });
      return outcome;
    },
    nextStep: () => runtime.next(),
    backStep: () => runtime.back(),
    restartGuide: () => runtime.restart(),
  };
}
