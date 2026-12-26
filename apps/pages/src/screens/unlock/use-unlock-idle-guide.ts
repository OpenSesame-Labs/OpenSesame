import { loadGuidance } from "@opensesame/app-core/lib/guidance.js";
import { sessionTutorialsPaused } from "@opensesame/app-core/lib/tutorial-queue.js";
import { GATE_GOALS } from "@opensesame/app-core/tutorial/registry/gate-goals.js";
import { useContext, useEffect, useRef, useSyncExternalStore } from "react";
import {
  getGateSupport,
  subscribeGateSupport,
} from "../../tutorial/gate-support.js";
import { guideSnapshotActive } from "../../tutorial/guide-snapshot-active.js";
import type { SupportController, SupportView } from "../../tutorial/session.js";
import { emptyView } from "../../tutorial/session-view.js";
import { SupportContext } from "../../tutorial/support-context.js";

const DEFAULT_IDLE_MS = 9_000;
const GOAL_ID = "gate.unlock.idle";

/**
 * Playwright sets `__UNLOCK_IDLE_GUIDE_MS` before the page loads. Read it when
 * the timer is scheduled so an init script is visible without a rebuild of
 * the module graph, and so the unit test's unset default stays nine seconds.
 */
export function unlockIdleGuideDelayMs(): number {
  const raw = (globalThis as { __UNLOCK_IDLE_GUIDE_MS?: unknown })
    .__UNLOCK_IDLE_GUIDE_MS;
  if (
    typeof raw === "number" &&
    Number.isFinite(raw) &&
    raw >= 0 &&
    raw <= 60_000
  ) {
    return raw;
  }
  return DEFAULT_IDLE_MS;
}

const suppressedThisSession = new Set<string>();

export function unlockIdleGuideSuppressedThisSession(): boolean {
  return suppressedThisSession.has(GOAL_ID);
}

export function suppressUnlockIdleGuideSession(): void {
  suppressedThisSession.add(GOAL_ID);
}

/** Test-only: session suppression is module memory. */
export function clearUnlockIdleGuideSuppressionForTests(): void {
  suppressedThisSession.delete(GOAL_ID);
}

function idleGuideSource(): string | null {
  const goal = GATE_GOALS.find((entry) => entry.id === GOAL_ID);
  if (!goal) return null;
  const source = goal.guide;
  return typeof source === "string" ? source : null;
}

/**
 * After idle time on the unlock key ceremony, highlight the go control once per
 * session — the same guide system as first-visit offers, without new chrome.
 */
const NO_SUPPORT_VIEW: SupportView = emptyView("/vault");

function subscribeNothing(): () => void {
  return () => {};
}

function fallbackView(): SupportView {
  return NO_SUPPORT_VIEW;
}

/**
 * The unlock form's unit tests render without the support shell. Missing
 * support skips the idle coach; it must not take the form down with it.
 */
function useMaybeSupport(): {
  support: SupportController | null;
  view: SupportView;
} {
  const shell = useContext(SupportContext);
  const gate = useSyncExternalStore(
    subscribeGateSupport,
    getGateSupport,
    getGateSupport,
  );
  // The gate controller is the one whose route names the unlock ceremony.
  // A shell controller above the form still reports the address-bar route.
  const support = gate ?? shell;
  const view = useSyncExternalStore(
    support ? support.subscribe : subscribeNothing,
    support ? support.view : fallbackView,
    support ? support.view : fallbackView,
  );
  return { support, view };
}

function unlockRoute(route: string): boolean {
  return route === "/unlock/form" || route === "/unlock/passkey";
}

export function useUnlockIdleGuide({
  enabled,
  busy,
}: {
  enabled: boolean;
  busy: boolean;
}) {
  const { view, support } = useMaybeSupport();
  const popped = useRef(false);
  const route = view.route;
  // Occupancy is read from the live controller and from this ref. It is not
  // an effect dependency: `startGuide` sets `guideReserved` and then the
  // running snapshot, and that re-render must not cancel the start it belongs
  // to. A separate effect pauses the idle clock when something else occupies
  // the screen.
  const occupied =
    view.open || view.guideReserved || guideSnapshotActive(view.guide);
  const occupiedRef = useRef(occupied);
  occupiedRef.current = occupied;
  const seenOccupied = useRef(occupied);
  const flight = useRef(false);
  const arm = useRef<(() => void) | null>(null);
  const clearArm = useRef<(() => void) | null>(null);
  /**
   * The current effect's `schedule`. A flight that outlives the effect that
   * started it hands the screen back through this, because the effect that
   * replaced it found the flight flag up and could not arm.
   */
  const reschedule = useRef<(() => void) | null>(null);
  const live = useRef({ enabled, busy, route });
  live.current = { enabled, busy, route };

  useEffect(() => {
    if (!support) return;
    if (!enabled || busy) return;
    if (sessionTutorialsPaused()) return;
    if (unlockIdleGuideSuppressedThisSession()) return;
    if (loadGuidance().tours.includes(GOAL_ID)) return;
    if (!unlockRoute(route)) return;
    const source = idleGuideSource();
    if (!source) return;

    let timer: ReturnType<typeof setTimeout> | undefined;
    let cancelled = false;
    let generation = 0;

    // Checked again after the engine loads. `guideReserved` is set by this
    // start itself, so it is not a reason to drop the attempt. `cancelled`
    // is a real teardown (route, busy, enabled, unmount), not the reservation
    // this start publishes.
    const stillWanted = () => {
      if (cancelled) return false;
      const now = live.current;
      if (!now.enabled || now.busy || !unlockRoute(now.route)) return false;
      const current = support.view();
      return (
        unlockRoute(current.route) &&
        !current.open &&
        !guideSnapshotActive(current.guide) &&
        !unlockIdleGuideSuppressedThisSession() &&
        !sessionTutorialsPaused() &&
        !loadGuidance().tours.includes(GOAL_ID)
      );
    };

    const schedule = () => {
      if (cancelled || flight.current) return;
      const token = ++generation;
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (cancelled || token !== generation || !stillWanted()) return;
        const current = support.view();
        if (current.guideReserved || guideSnapshotActive(current.guide)) {
          return;
        }
        flight.current = true;
        let pending: Promise<void>;
        // Set only when the engine asks and the answer is yes. An early
        // return (failed load, superseded start) resolves without asking
        // and must not suppress the session.
        let accepted = false;
        // Clear the flight before any retry. `schedule` returns while
        // `flight.current` is set, so a throw, a rejection, or a declined
        // `stillWanted` would otherwise leave the flag up and the idle
        // screen with no later coach. The occupancy effect also skips while
        // the flag is set, and it has already missed the reservation drop
        // by the time the promise settles. A suppressed session does not
        // arm again; `stillWanted` carries that check.
        const settleFlight = () => {
          flight.current = false;
          if (cancelled) {
            // This effect was torn down mid-flight: busy, enabled, route or
            // support changed while the engine loaded. The start belonged to
            // it, but a screen that is still idle belongs to the effect that
            // replaced it, and that one found the flag up and could not arm.
            if (!occupiedRef.current) reschedule.current?.();
            return;
          }
          if (!stillWanted()) return;
          schedule();
        };
        try {
          pending = support.startGuide(source, "authored", () => {
            const ok = !cancelled && token === generation && stillWanted();
            accepted = ok;
            return ok;
          });
        } catch {
          settleFlight();
          return;
        }
        // Do not mark the session popped until the start is still wanted.
        // A pointer in this window used to suppress even when start rejected
        // after navigation. Reservation flipping `occupied` is not that
        // pointer: `cancelled` stays false for the life of this effect.
        try {
          void pending
            .then(() => {
              if (!accepted || cancelled || token !== generation) {
                popped.current = false;
                return;
              }
              const now = live.current;
              if (!now.enabled || now.busy || !unlockRoute(now.route)) {
                popped.current = false;
                return;
              }
              popped.current = true;
              suppressUnlockIdleGuideSession();
            })
            .catch(() => {
              if (token === generation) popped.current = false;
            })
            .finally(() => {
              settleFlight();
            });
        } catch {
          settleFlight();
        }
      }, unlockIdleGuideDelayMs());
    };

    const onInteract = () => {
      // The running idle guide, or any other occupancy, is not a fresh idle
      // clock. Resetting here used to drop the in-flight start.
      if (flight.current || occupiedRef.current) return;
      if (popped.current) suppressUnlockIdleGuideSession();
      schedule();
    };

    arm.current = () => {
      if (cancelled || flight.current) return;
      schedule();
    };
    reschedule.current = schedule;
    clearArm.current = () => {
      if (flight.current) return;
      generation += 1;
      clearTimeout(timer);
    };

    for (const type of ["pointerdown", "keydown", "touchstart"] as const) {
      window.addEventListener(type, onInteract, { passive: true });
    }
    if (!occupiedRef.current) schedule();

    return () => {
      cancelled = true;
      generation += 1;
      clearTimeout(timer);
      arm.current = null;
      clearArm.current = null;
      reschedule.current = null;
      if (!unlockIdleGuideSuppressedThisSession()) popped.current = false;
      for (const type of ["pointerdown", "keydown", "touchstart"] as const) {
        window.removeEventListener(type, onInteract);
      }
    };
    // `occupied` is tracked in `occupiedRef` and the effect below. Listing it
    // here re-runs this cleanup when `startGuide` reserves the slot and
    // aborts that start.
  }, [busy, enabled, route, support]);

  useEffect(() => {
    if (seenOccupied.current === occupied) return;
    seenOccupied.current = occupied;
    if (flight.current) return;
    if (occupied) clearArm.current?.();
    else arm.current?.();
  }, [occupied]);
}
