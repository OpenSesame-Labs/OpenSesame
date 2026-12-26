/**
 * The card's foot: the cue, Back, and Next. Next moves a step once per
 * activation. A press is one activation however many click events follow it,
 * and a press made before its step was ready moves only the step it was made
 * on — never whichever tour is current a microtask later.
 */

import type { GuideTourView } from "@opensesame/guide-runtime";
import {
  type ReactElement,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type Ref,
  useRef,
} from "react";
import {
  IconAlert,
  IconCheck,
  IconChevronLeft,
  IconChevronRight,
  IconRefresh,
} from "../../components/Icons.js";
import type { SupportController } from "../session.js";
import { focusStepTextTarget } from "./guide-text-focus.js";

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

/** One beat of one run. The closing card repeats the last step number. */
function sameBeat(left: GuideTourView, right: GuideTourView): boolean {
  return (
    left.step === right.step &&
    left.kind === right.kind &&
    left.target === right.target &&
    left.message === right.message
  );
}

type KeyEvents = {
  readonly onPointerDown: (event: ReactPointerEvent<HTMLButtonElement>) => void;
  readonly onPointerUp: () => void;
  readonly onPointerCancel: () => void;
  readonly onClick: (event: ReactMouseEvent<HTMLButtonElement>) => void;
};

/**
 * How far one activation of the go key may go, read at the last moment: a
 * filled field blurs on the press and re-renders the card before the click.
 */
function useNextKey(
  tour: GuideTourView,
  support: SupportController,
  canNext: boolean,
): KeyEvents {
  const canNextNow = useRef(canNext);
  const tourNow = useRef(tour);
  const supportNow = useRef(support);
  canNextNow.current = canNext;
  tourNow.current = tour;
  supportNow.current = support;
  /** A primary press began on Next and has not ended without its click. */
  const pressed = useRef(false);
  /** This activation already moved its step. A second event for it is ignored. */
  const advanced = useRef(false);
  /** The step a not-yet-ready click waits on, while nothing later replaced it. */
  const deferred = useRef<GuideTourView | null>(null);

  const advance = (clicked: GuideTourView): void => {
    deferred.current = null;
    if (
      advanced.current ||
      !canNextNow.current ||
      !sameBeat(tourNow.current, clicked)
    ) {
      return;
    }
    advanced.current = true;
    focusStepTextTarget(clicked, 1);
    supportNow.current.nextStep();
  };
  /** The step was not ready at the click; its blur may ready it a microtask later. */
  const defer = (clicked: GuideTourView): void => {
    deferred.current = clicked;
    queueMicrotask(() => {
      queueMicrotask(() => {
        if (deferred.current === clicked) advance(clicked);
      });
    });
  };
  /** A press that ends without a click (released elsewhere) is over. */
  const pressEnded = (): void => {
    setTimeout(() => {
      pressed.current = false;
    }, 0);
  };
  return {
    onPointerDown: (event) => {
      if (event.button !== 0) return;
      pressed.current = true;
      advanced.current = false;
      deferred.current = null;
      if (!canNextNow.current) return;
      // A filled field blurs on this press and re-renders the card before
      // click, which drops nextStep once the step is satisfied. Cancel the
      // press and advance here. A mouse click may not follow.
      event.preventDefault();
      advance(tourNow.current);
    },
    onPointerUp: pressEnded,
    onPointerCancel: pressEnded,
    onClick: (event) => {
      // A click inside a press belongs to that press, whatever its detail: a
      // press that already moved the step does not move it again. Outside a
      // press, detail 0 is the keyboard (or a programmatic click), which is
      // an activation of its own.
      const inPress = pressed.current;
      pressed.current = false;
      if (!inPress && event.detail === 0) {
        deferred.current = null;
        advanced.current = false;
        advance(tourNow.current);
        return;
      }
      if (advanced.current) return;
      if (canNextNow.current) {
        advance(tourNow.current);
        return;
      }
      // pointerdown found the step not ready. A prefilled field becomes ready
      // on blur after that pointerdown, so this click is the same gesture and
      // reads canNext again, for its own step only.
      defer(tourNow.current);
    },
  };
}

/** The go key: Next on a step, Done on the closing card. */
function NextKey({
  tour,
  support,
  primary,
  canNext,
  closing,
}: {
  tour: GuideTourView;
  support: SupportController;
  primary: Ref<HTMLButtonElement>;
  canNext: boolean;
  closing: boolean;
}): ReactElement {
  const events = useNextKey(tour, support, canNext);
  return (
    <button
      ref={primary}
      type="button"
      className="coach__btn coach__btn--go"
      aria-disabled={!canNext ? true : undefined}
      {...events}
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
  );
}

/** "Complete this step" on an action step; "not on screen" when its control is gone. */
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
  primary: Ref<HTMLButtonElement>;
  firstVault: boolean;
  canBack: boolean;
  requiredAction: boolean;
  ready: boolean;
}): ReactElement {
  const closing = tour.kind === "close";
  const replay = firstVault ? "Replay steps" : "Replay";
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
            aria-label={replay}
            disabled={!ready}
            onClick={() => support.replayGuide()}
          >
            <IconRefresh size={15} />
            <span>{replay}</span>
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
        <NextKey
          tour={tour}
          support={support}
          primary={primary}
          canNext={canAdvanceStep(ready, requiredAction, tour.action)}
          closing={closing}
        />
      </div>
    </footer>
  );
}
