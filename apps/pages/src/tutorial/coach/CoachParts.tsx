/**
 * The pieces of the tutorial card: the dim with its aperture, the meter, the
 * head and the foot. Each draws data the runtime already published and holds
 * no state of its own.
 */

import { FIRST_VAULT_GATE_WALK_STEPS } from "@opensesame/app-core/tutorial/registry/first-vault-guide.js";
import { readGuideTextReady } from "@opensesame/app-core/tutorial/registry/state.js";
import { resolveGuideTargetElement } from "@opensesame/app-core/tutorial/registry/targets.js";
import { type GuideTourView, planGuideSteps } from "@opensesame/guide-runtime";
import {
  type CSSProperties,
  type ReactElement,
  useEffect,
  useRef,
} from "react";
import { IconKey } from "../../components/IconKey.js";
import {
  IconAlert,
  IconCheck,
  IconChevronLeft,
  IconChevronRight,
  IconRefresh,
  IconSupport,
  IconX,
} from "../../components/Icons.js";
import type { SupportController } from "../session.js";
import { runningTourPresentIndex, runningTourProgram } from "../tour-runner.js";
import { focusStepTextTarget } from "./guide-text-focus.js";
import { type Box, type CoachPlacement, isTightViewport } from "./placement.js";

/** How far the aperture stands off the control it lights. */
export const APERTURE_PAD = 6;

export const CLOSING_TEXT = "Tutorial complete.";

/**
 * Next and ArrowRight move only while the tour is waiting and, when this
 * walk requires the highlighted action, that action is already done.
 */
export function canAdvanceStep(
  ready: boolean,
  requiredAction: boolean,
  action: boolean,
): boolean {
  return ready && (!requiredAction || !action);
}

/** True when this render still sees a text field that has not published ready. */
function guideTextGateClosed(target: string | null): boolean {
  if (!target) return false;
  const node = resolveGuideTargetElement(target);
  if (!node?.hasAttribute("data-guide-text-ready")) return false;
  return node.getAttribute("data-guide-text-ready") !== "true";
}

/**
 * Blur publishes the predicate before React commits `useGuideTextReadyStep`.
 * The attribute is the same signal the hook reads.
 */
function guideTextReadyNow(target: string | null): boolean {
  if (!target) return false;
  if (readGuideTextReady(target)) return true;
  return (
    resolveGuideTargetElement(target)?.getAttribute("data-guide-text-ready") ===
    "true"
  );
}

/**
 * The beat on screen ends when its field publishes `guide.text-ready`.
 * Blur opening that gate is the step, so Next may move in the same gesture.
 * The password step waits on `editor.password.committed` instead: text-ready
 * on blur must not call `nextStep` or focus the following field.
 * With no live cursor, that password target is the same exception.
 */
function presentingBeatWaitsForGuideText(tour: GuideTourView): boolean {
  const program = runningTourProgram();
  const cursor = runningTourPresentIndex();
  if (!program || cursor === null) {
    return tour.target !== "item.editor.password";
  }
  const beats = planGuideSteps(program).beats;
  const beat =
    beats.find((item) => item.present === cursor) ??
    beats.find((item) => cursor >= item.start && cursor < item.end);
  const until = beat?.until;
  if (
    until?.subject === "state" &&
    until.predicate.startsWith("guide.text-ready.")
  ) {
    return true;
  }
  if (until) return false;
  return tour.target !== "item.editor.password";
}

/** Describe a recovery control when the original action cannot yet succeed. */
export function coachMessage(
  tour: GuideTourView,
  requiredAction: boolean,
  ready: boolean,
  recovery: "edit" | "options" | "pepper" | "save" | "",
): string | null {
  if (recovery === "edit")
    return "There is no generated password to copy. Select Edit.";
  if (recovery === "options")
    return "Open Password options to change the pepper position.";
  if (recovery === "pepper")
    return "Set the pepper position to end or turn off Include pepper.";
  if (recovery === "save") return "Select Save item to save the password.";
  if (
    requiredAction &&
    ready &&
    !tour.action &&
    tour.target === "editor.password-options"
  )
    return "Password options are open. Select Next.";
  return tour.message;
}

type TourProgress = { offset: number; count: number };

/**
 * The shell continuation's length, pinned to the authored walk in
 * `@opensesame/app-core/tutorial/registry/first-vault-guide.ts`.
 * CoachHud.test.tsx re-derives it from the guide, so an edit that changes the
 * walk's length fails the meter test instead of drifting the counter silently.
 */
export const FIRST_VAULT_SHELL_STEPS = 7;

/** Join the create page's steps to their continuation in the shell. */
export function firstVaultTourProgress(target: string | null): TourProgress {
  return {
    offset: target?.startsWith("unlock.") ? 0 : FIRST_VAULT_GATE_WALK_STEPS,
    count: FIRST_VAULT_GATE_WALK_STEPS + FIRST_VAULT_SHELL_STEPS,
  };
}

export function padded(box: Box): Box {
  return {
    left: box.left - APERTURE_PAD,
    top: box.top - APERTURE_PAD,
    width: box.width + APERTURE_PAD * 2,
    height: box.height + APERTURE_PAD * 2,
  };
}

/** The four panels of dim around an aperture; pointer events pass through. */
export function Dim({
  hole,
  viewport,
  gliding,
}: {
  hole: Box | null;
  viewport: { width: number; height: number };
  gliding: boolean;
}): ReactElement {
  const box = hole ?? {
    left: viewport.width / 2,
    top: viewport.height / 2,
    width: 0,
    height: 0,
  };
  const top = Math.max(0, box.top);
  const bottom = Math.max(top, box.top + box.height);
  const left = Math.max(0, box.left);
  const right = Math.max(left, box.left + box.width);
  const panel = (style: CSSProperties): ReactElement => (
    <div
      className={`coach__dim${gliding ? " is-gliding" : ""}`}
      style={style}
      aria-hidden="true"
    />
  );
  return (
    <>
      {panel({ top: 0, left: 0, width: "100%", height: top })}
      {panel({ top: bottom, left: 0, width: "100%", bottom: 0 })}
      {panel({ top, left: 0, width: left, height: bottom - top })}
      {panel({ top, left: right, right: 0, height: bottom - top })}
    </>
  );
}

export function Ring({
  hole,
  gliding,
  action,
}: {
  hole: Box;
  gliding: boolean;
  action: boolean;
}): ReactElement {
  return (
    <div
      className={`coach__ring${gliding ? " is-gliding" : ""}${action ? " is-action" : ""}`}
      style={{
        left: hole.left,
        top: hole.top,
        width: hole.width,
        height: hole.height,
      }}
      aria-hidden="true"
    />
  );
}

export function Meter({ tour }: { tour: GuideTourView }): ReactElement {
  const positions = Array.from(
    { length: Math.max(tour.count, 1) },
    (_, at) => at + 1,
  );
  return (
    <div className="coach__meter" aria-hidden="true">
      {positions.map((position) => {
        const state =
          tour.kind === "close" || position < tour.step
            ? "done"
            : position === tour.step
              ? "now"
              : "ahead";
        return (
          <span key={position} className={`coach__seg coach__seg--${state}`} />
        );
      })}
    </div>
  );
}

/** "Step 2 of 5", or "Complete" on the closing card. */
export function counterOf(tour: GuideTourView): string {
  if (tour.kind === "close") return "Complete";
  return tour.count > 0 ? `Step ${tour.step} of ${tour.count}` : "";
}

/** The coach exit key, found by attribute so focus never depends on copy. */
export const COACH_EXIT_SELECTOR = "[data-coach-exit]";

export function Head({
  titleId,
  title,
  counter,
  closing,
  support,
}: {
  titleId: string;
  title: string;
  counter: string;
  closing: boolean;
  support: SupportController;
}): ReactElement {
  return (
    <header className="coach__head">
      <span className="coach__mark" aria-hidden="true">
        {closing ? <IconCheck size={16} /> : <IconSupport size={16} />}
      </span>
      <h2 className="coach__title" id={titleId}>
        <span className="visually-hidden">Tutorial: </span>
        {title}
      </h2>
      <span className="coach__count">{counter}</span>
      <IconKey
        small
        label="Exit tutorial"
        data-coach-exit=""
        onClick={() => support.stopGuide()}
      >
        <IconX size={15} />
      </IconKey>
    </header>
  );
}

function Cue({
  missing,
  action,
}: {
  missing: boolean;
  action: boolean;
}): ReactElement | null {
  if (missing) {
    return (
      <>
        <IconAlert size={14} />
        not on screen
      </>
    );
  }
  if (!action) return null;
  return (
    <>
      <span className="coach__pulse" aria-hidden="true" />
      Complete this step
    </>
  );
}

export function Foot({
  tour,
  missing,
  support,
  primary,
  firstVault,
  canBack,
  requiredAction,
  ready,
}: {
  tour: GuideTourView;
  missing: boolean;
  support: SupportController;
  primary: React.Ref<HTMLButtonElement>;
  firstVault: boolean;
  canBack: boolean;
  requiredAction: boolean;
  ready: boolean;
}): ReactElement {
  const closing = tour.kind === "close";
  const canNext = canAdvanceStep(ready, requiredAction, tour.action);
  // The press reads these after blur. A prefilled field publishes text-ready
  // in that blur, before React commits `useGuideTextReadyStep`.
  const canNextNow = useRef(canNext);
  const readyNow = useRef(ready);
  const requiredNow = useRef(requiredAction);
  const tourNow = useRef(tour);
  const supportNow = useRef(support);
  // Captured for this render. A blur later in the gesture opens the gate
  // before the next commit; an action that was already open stays put.
  const textGateClosedNow = useRef(guideTextGateClosed(tour.target));
  canNextNow.current = canNext;
  readyNow.current = ready;
  requiredNow.current = requiredAction;
  tourNow.current = tour;
  supportNow.current = support;
  textGateClosedNow.current = guideTextGateClosed(tour.target);
  const advancedOnPointer = useRef(false);
  const textReadyFrame = useRef(0);
  // Sampled on pointerdown, before blur. A prefilled password is not
  // guide-text-ready yet; the blur of this press must not finish the step.
  const textReadyBeforeGesture = useRef(false);
  useEffect(() => () => cancelAnimationFrame(textReadyFrame.current), []);
  const blurTextReadyMayAdvance = (): boolean => {
    if (!tourNow.current.action || textReadyBeforeGesture.current) return true;
    return presentingBeatWaitsForGuideText(tourNow.current);
  };
  const canAdvanceNow = (): boolean =>
    canNextNow.current ||
    (readyNow.current &&
      requiredNow.current &&
      textGateClosedNow.current &&
      guideTextReadyNow(tourNow.current.target) &&
      blurTextReadyMayAdvance());
  const advance = (): boolean => {
    if (advancedOnPointer.current || !canAdvanceNow()) return false;
    advancedOnPointer.current = true;
    cancelAnimationFrame(textReadyFrame.current);
    textReadyFrame.current = 0;
    focusStepTextTarget(tourNow.current, 1);
    supportNow.current.nextStep();
    return true;
  };
  const advanceAfterTextReady = (): void => {
    if (advancedOnPointer.current || !blurTextReadyMayAdvance()) return;
    cancelAnimationFrame(textReadyFrame.current);
    textReadyFrame.current = requestAnimationFrame(() => {
      textReadyFrame.current = 0;
      advance();
    });
  };
  return (
    <footer className="coach__foot">
      <span className="coach__cue">
        <Cue missing={missing} action={tour.action} />
      </span>
      <div className="coach__keys">
        {closing ? (
          <button
            type="button"
            className="coach__btn"
            aria-label={firstVault ? "Replay steps" : "Replay"}
            disabled={!ready}
            onClick={() => support.replayGuide()}
          >
            <IconRefresh size={15} />
            <span>{firstVault ? "Replay steps" : "Replay"}</span>
          </button>
        ) : (
          <button
            type="button"
            className="coach__btn coach__btn--back"
            aria-label="Back"
            disabled={!ready || !canBack}
            onClick={() => {
              if (!ready || !canBack) return;
              focusStepTextTarget(tour, -1);
              support.backStep();
            }}
          >
            <IconChevronLeft size={15} />
            <span>Back</span>
          </button>
        )}
        <button
          ref={primary}
          type="button"
          className="coach__btn coach__btn--go"
          aria-disabled={!canNext ? true : undefined}
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            advancedOnPointer.current = false;
            textReadyBeforeGesture.current = guideTextReadyNow(
              tourNow.current.target,
            );
            if (!canNextNow.current) return;
            // A filled field blurs on this press and re-renders the card
            // before click, which drops nextStep once the step is satisfied.
            // Cancel the press and advance here. A mouse click may not follow.
            event.preventDefault();
            advance();
          }}
          onClick={(event) => {
            // Keyboard activation is a click with no pointer press.
            if (event.detail === 0) {
              advancedOnPointer.current = false;
              textReadyBeforeGesture.current = guideTextReadyNow(
                tourNow.current.target,
              );
              advance();
              return;
            }
            // pointerdown already moved a step that was ready. A prefilled
            // name field becomes ready on blur after that pointerdown, so
            // this click is the same gesture and reads the predicate, not
            // the commit `useGuideTextReadyStep` has not made yet. A password
            // step whose action is still open was not ready before the press
            // and must stay put.
            if (advancedOnPointer.current) return;
            if (advance()) return;
            advanceAfterTextReady();
          }}
        >
          {closing ? (
            <>
              Done
              <IconCheck size={15} />
            </>
          ) : (
            <>
              Next
              <IconChevronRight size={15} />
            </>
          )}
        </button>
      </div>
    </footer>
  );
}

export function viewportDockStyle(
  placement: CoachPlacement | null,
  viewport: {
    width: number;
    height: number;
    offsetLeft: number;
    rightOffset: number;
    offsetTop: number;
    bottomOffset: number;
  },
): CSSProperties {
  if (placement?.kind !== "dock") {
    return { maxWidth: `calc(${viewport.width}px - 1.5rem)` };
  }
  const horizontal = {
    left: `calc(0.5rem + ${viewport.offsetLeft}px)`,
    right: `calc(0.5rem + ${viewport.rightOffset}px)`,
  };
  const edge = isTightViewport(viewport) ? "0px" : "0.5rem";
  if (placement.edge === "top") {
    return {
      ...horizontal,
      top: `calc(${edge} + env(safe-area-inset-top, 0px) + ${viewport.offsetTop}px)`,
    };
  }
  return {
    ...horizontal,
    bottom: `calc(${edge} + env(safe-area-inset-bottom, 0px) + ${viewport.bottomOffset}px)`,
  };
}
