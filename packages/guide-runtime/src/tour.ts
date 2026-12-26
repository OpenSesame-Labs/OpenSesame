/**
 * Tour mode: a person walking a tutorial at their own pace.
 *
 * `auto` mode is a trajectory — it runs to the next observation boundary and
 * every wait carries a deadline. A tutorial is the other thing: it holds on
 * each step until the person says Next, it moves on by itself when they do
 * the thing it points at, it never times out on somebody reading, and when a
 * control is not on screen it keeps the step as text instead of failing the
 * guide. Back and Replay exist because a person who missed a step should be
 * able to read it again.
 *
 * Nothing here is new authority. The directives are the same ten, the checks
 * are the same checks (`checkProgram` ran before this does), and Next is the
 * *person's* command arriving through `post`: the runtime still cannot click,
 * type or submit, and a command that arrives while no step is listening is
 * dropped rather than remembered, so a double press cannot skip a step the
 * person never read.
 */

import type {
  GuideProgram,
  GuideRouteId,
  WaitInstruction,
} from "@opensesame/guide-lang";

import { type GuideBeat, type GuidePlan, planGuideSteps } from "./plan.js";
import type {
  GuideOutcome,
  GuideRuntimeError,
  GuideRuntimePorts,
  GuideRuntimeStatus,
  GuideTourView,
} from "./ports.js";
import { alreadyHolds, observeWait, viewOf, watchStep } from "./tour-waits.js";

export type TourCommand = "next" | "back" | "restart";

/** The slice of a run the tour loop reads and writes. */
export type TourRun = {
  readonly goal: GuideProgram["goal"];
  readonly controller: AbortController;
  /** Set only while a step is listening; `post` is a no-op otherwise. */
  wake: ((command: TourCommand) => void) | null;
};

export type TourHost = {
  readonly ports: GuideRuntimePorts;
  isLive(run: TourRun): boolean;
  publish(
    run: TourRun,
    status: GuideRuntimeStatus,
    tour: GuideTourView | null,
    index: number,
  ): void;
  settle(run: TourRun, outcome: GuideOutcome): void;
  fail(run: TourRun, error: GuideRuntimeError): void;
};

/** How long a step waits for its control to appear before it shows as text. */
export const TOUR_APPEAR_GRACE_MS = 2500;
/** How long a preamble wait is allowed to hold before the step is shown anyway. */
const PREAMBLE_PATIENCE_MS = 5000;

type Wake =
  | { readonly kind: "command"; readonly command: TourCommand }
  | { readonly kind: "aborted" };

type Raced =
  Wake | { readonly kind: "observed" } | { readonly kind: "elapsed" };

/** Delivers a person's command to the step that is listening, if any. */
export function postTourCommand(run: TourRun, command: TourCommand): void {
  run.wake?.(command);
}

type Listener = { readonly promise: Promise<Wake>; readonly stop: () => void };

function listen(run: TourRun): Listener {
  let release: (wake: Wake) => void = () => {};
  const promise = new Promise<Wake>((resolve) => {
    release = resolve;
  });
  const onAbort = (): void => release({ kind: "aborted" });
  const own = (command: TourCommand): void => {
    release({ kind: "command", command });
  };
  run.wake = own;
  if (run.controller.signal.aborted) onAbort();
  else run.controller.signal.addEventListener("abort", onAbort, { once: true });
  return {
    promise,
    stop: () => {
      if (run.wake === own) run.wake = null;
      run.controller.signal.removeEventListener("abort", onAbort);
    },
  };
}

/**
 * Races a wait against the person and, optionally, a patience deadline. The
 * losing sides are aborted, so nothing keeps listening after a step moves on.
 */
async function raceWith(
  host: TourHost,
  run: TourRun,
  observe: ((signal: AbortSignal) => Promise<void>) | null,
  patienceMs: number | null,
): Promise<Raced> {
  const listener = listen(run);
  const side = new AbortController();
  const sides: Promise<Raced>[] = [listener.promise];
  if (observe !== null) {
    sides.push(
      observe(side.signal).then(
        () => ({ kind: "observed" }) as const,
        () => ({ kind: "aborted" }) as const,
      ),
    );
  }
  if (patienceMs !== null) {
    sides.push(
      host.ports.clock
        .after(patienceMs, side.signal)
        .then(() => ({ kind: "elapsed" }) as const),
    );
  }
  try {
    return await Promise.race(sides);
  } finally {
    side.abort();
    listener.stop();
  }
}

/** What a beat's entry decided: carry on to present it, or move the cursor. */
type Entry =
  | { readonly kind: "present"; readonly degraded: boolean }
  | { readonly kind: "move"; readonly command: TourCommand }
  | { readonly kind: "stop" };

type TourContext = {
  readonly host: TourHost;
  readonly run: TourRun;
  readonly program: GuideProgram;
  readonly plan: GuidePlan;
};

/**
 * What an interrupted wait means for the step being entered: the run ended,
 * Back or Replay leaves the step, and Next only stops the waiting — the step
 * is still shown. `null` is "carry on".
 */
function interruption(raced: Raced, live: boolean): Entry | null {
  if (!live || raced.kind === "aborted") return { kind: "stop" };
  if (raced.kind === "command" && raced.command !== "next") {
    return { kind: "move", command: raced.command };
  }
  return null;
}

/** The automatic part of a step: navigation, scrolling and the waits that make it ready. */
async function runPreamble(
  ctx: TourContext,
  beat: GuideBeat,
): Promise<Entry | null> {
  const { host, run, program } = ctx;
  const { ports } = host;
  // A synthetic close has no presenting instruction (`present` is -1): all of
  // its instructions are the preamble.
  const last = beat.present < 0 ? beat.end : beat.present;
  for (let index = beat.start; index < last; index += 1) {
    const instruction = program.instructions[index];
    if (instruction === undefined) continue;
    if (instruction.kind === "navigate") {
      ports.routes.navigate(instruction.route);
    } else if (instruction.kind === "scroll") {
      if (ports.targets.isMounted(instruction.target)) {
        await ports.renderer.scroll({ target: instruction.target });
      }
    } else if (instruction.kind === "wait") {
      const raced = await raceWith(
        host,
        run,
        (signal) => observeWait(ports, instruction, signal),
        Math.min(instruction.timeoutMs, PREAMBLE_PATIENCE_MS),
      );
      const stopped = interruption(raced, host.isLive(run));
      if (stopped !== null) return stopped;
    }
  }
  return null;
}

/** Back and Replay return to the screen a step expects, not wherever the person drifted. */
async function restoreRoute(
  ctx: TourContext,
  route: GuideRouteId | null,
  away = false,
): Promise<Entry | null> {
  const { host, run } = ctx;
  const { ports } = host;
  if (route === null || (!away && ports.routes.current() === route))
    return null;
  if (!ports.routes.isKnown(route)) return null;
  ports.routes.navigate(route);
  const raced = await raceWith(
    host,
    run,
    (signal) => ports.routes.observe(route, signal),
    PREAMBLE_PATIENCE_MS,
  );
  return interruption(raced, host.isLive(run));
}

/**
 * Gives a step's control a moment to appear, then lights it. A control that
 * never comes is not a failure: the step is shown as text.
 */
async function lightTarget(
  ctx: TourContext,
  beat: GuideBeat,
  target: NonNullable<GuideBeat["target"]>,
): Promise<Entry> {
  const { host, run } = ctx;
  const { ports } = host;
  let mounted = ports.targets.isMounted(target);
  if (!mounted) {
    const raced = await raceWith(
      host,
      run,
      (signal) =>
        ports.targets.observe(target, "appear", signal, {
          allowOffscreen: true,
        }),
      TOUR_APPEAR_GRACE_MS,
    );
    const interrupted = interruption(raced, host.isLive(run));
    if (interrupted !== null) return interrupted;
    // Next only stops the waiting: the step is still shown, as text when the
    // control never mounted.
    mounted = ports.targets.isMounted(target);
  }
  if (!mounted) return { kind: "present", degraded: true };

  await ports.renderer.scroll({ target });
  if (!host.isLive(run)) return { kind: "stop" };
  if (beat.pointer !== null && beat.message !== null) {
    const request = { target, message: beat.message, side: beat.side };
    if (beat.pointer === "focus") await ports.renderer.focus(request);
    else if (beat.pointer === "hint") await ports.renderer.hint(request);
    else await ports.renderer.annotate(request);
  }
  return host.isLive(run)
    ? { kind: "present", degraded: false }
    : { kind: "stop" };
}

async function enter(
  ctx: TourContext,
  beat: GuideBeat,
  arrived: "forward" | "back",
): Promise<Entry> {
  const { host, run, plan } = ctx;
  host.ports.renderer.clear();
  host.publish(run, "running", viewOf(plan, beat, false), beat.start);

  const prepared = await runPreamble(ctx, beat);
  if (prepared !== null) return prepared;
  if (arrived === "back") {
    // A step whose control is on screen is already where it expects to be:
    // a connector page has no route of its own, so restoring the list it was
    // opened from would take its form away. A control that is not on screen
    // is somewhere the route does not name — the same connector page, seen
    // from the list's step — so the route is entered again.
    const onScreen =
      beat.target !== null && host.ports.targets.isMounted(beat.target);
    const restored = onScreen
      ? null
      : await restoreRoute(ctx, beat.route, beat.target !== null);
    if (restored !== null) return restored;
  }
  return beat.target === null
    ? { kind: "present", degraded: false }
    : lightTarget(ctx, beat, beat.target);
}

/** Typing finishes in the field; Next, not the first character, leaves the step. */
function textReadyWait(wait: WaitInstruction | null): boolean {
  return (
    wait?.subject === "state" && wait.predicate.startsWith("guide.text-ready.")
  );
}

function mustRecheck(
  ports: GuideRuntimePorts,
  wait: WaitInstruction | null,
  held: boolean,
  raced: Raced,
  mountedCounts: boolean,
): boolean {
  if (!held) return false;
  if (raced.kind === "observed") return true;
  return (
    raced.kind === "command" &&
    raced.command === "next" &&
    wait !== null &&
    !alreadyHolds(ports, wait, mountedCounts)
  );
}

/** Holds a presented step until the person moves it, or does what it waits for. */
async function holdBeat(
  ctx: TourContext,
  beat: GuideBeat,
  degraded: boolean,
  arrived: "forward" | "back",
): Promise<Raced> {
  const { host, run, plan } = ctx;
  const { ports } = host;
  const until = beat.until;
  const nextTarget = plan.beats[beat.ordinal + 1]?.target ?? null;
  // Back revisits an action that may already have revealed a control. Keep
  // this step open even when that control has scrolled out of view.
  const mountedCounts =
    arrived === "back" &&
    until?.subject === "target" &&
    until.event === "appear";
  let missing = degraded;
  for (;;) {
    const holds = until !== null && alreadyHolds(ports, until, mountedCounts);
    host.publish(
      run,
      "waiting",
      viewOf(plan, beat, missing, holds),
      beat.present < 0 ? beat.start : beat.present,
    );
    const target = missing ? beat.target : null;
    const observeAppear = watchStep(ports, until, target, holds, nextTarget);
    // A missing spotlight only watches the control appear. A text-ready
    // field can finish while that control is still absent, and Next must
    // not leave either wait.
    const observeText =
      target !== null && until !== null && textReadyWait(until) && !holds
        ? (signal: AbortSignal) => observeWait(ports, until, signal)
        : null;
    const observe =
      observeAppear !== null && observeText !== null
        ? (signal: AbortSignal) =>
            Promise.race([observeAppear(signal), observeText(signal)])
        : observeAppear;
    const raced = await raceWith(host, run, observe, null);
    const textReady =
      until !== null &&
      textReadyWait(until) &&
      alreadyHolds(ports, until, mountedCounts);
    // Stay once the field is ready so Next can focus the following one.
    // An appear of the missing control is not that wait: light it again.
    if (raced.kind === "observed" && textReady) {
      const returned = target !== null && ports.targets.isMounted(target);
      if (!returned) continue;
    }
    // Next cannot leave a step whose wait is still false, including a
    // focus beat whose spotlight target is set. Doing the thing still
    // ends the hold; Back still leaves.
    if (
      raced.kind === "command" &&
      raced.command === "next" &&
      until !== null &&
      !alreadyHolds(ports, until, mountedCounts)
    ) {
      continue;
    }
    if (target === null) {
      if (mustRecheck(ports, until, holds, raced, mountedCounts)) continue;
      return raced;
    }
    if (raced.kind !== "observed") return raced;
    // A control that returns should be lit again and its action observed;
    // treating its appearance as the action would skip a required step.
    const entry = await lightTarget(ctx, beat, target);
    if (entry.kind === "stop") return { kind: "aborted" };
    if (entry.kind === "move")
      return { kind: "command", command: entry.command };
    missing = entry.degraded;
  }
}

function nextCursor(cursor: number, command: TourCommand): number {
  if (command === "restart") return 0;
  return command === "back" ? Math.max(0, cursor - 1) : cursor + 1;
}

export async function runTour(
  host: TourHost,
  run: TourRun,
  program: GuideProgram,
): Promise<void> {
  const ctx: TourContext = {
    host,
    run,
    program,
    plan: planGuideSteps(program),
  };
  let cursor = 0;
  let arrived: "forward" | "back" = "forward";

  while (host.isLive(run)) {
    const beat = ctx.plan.beats[cursor];
    if (beat === undefined) return;
    const entry = await enter(ctx, beat, arrived);
    if (!host.isLive(run) || entry.kind === "stop") return;
    let command: TourCommand = "next";
    if (entry.kind === "move") {
      command = entry.command;
    } else {
      const raced = await holdBeat(ctx, beat, entry.degraded, arrived);
      if (!host.isLive(run) || raced.kind === "aborted") return;
      if (raced.kind === "command") command = raced.command;
      if (
        raced.kind === "command" &&
        command === "next" &&
        beat.kind === "close"
      ) {
        host.ports.renderer.clear();
        host.publish(run, "done", null, beat.start);
        host.settle(run, { kind: "completed", goal: run.goal });
        return;
      }
      // Anything else that ends the hold — a command, or the person doing
      // what the step waits for — is a move; doing it is a Next.
    }
    cursor = nextCursor(cursor, command);
    arrived = command === "next" ? "forward" : "back";
  }
}
