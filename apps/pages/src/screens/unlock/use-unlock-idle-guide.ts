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
  // Occupancy is a boolean. A new support snapshot with the same route and
  // the same open/guide state must not restart the idle clock.
  const occupied =
    view.open || view.guideReserved || guideSnapshotActive(view.guide);
  const live = useRef({ enabled, busy });
  live.current = { enabled, busy };

  useEffect(() => {
    if (!support) return;
    if (!enabled || busy || occupied) return;
    if (sessionTutorialsPaused()) return;
    if (unlockIdleGuideSuppressedThisSession()) return;
    if (loadGuidance().tours.includes(GOAL_ID)) return;
    if (!unlockRoute(route)) return;
    const source = idleGuideSource();
    if (!source) return;

    let timer: ReturnType<typeof setTimeout>;

    const schedule = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        const now = live.current;
        if (!now.enabled || now.busy) return;
        const current = support.view();
        if (
          !unlockRoute(current.route) ||
          current.open ||
          current.guideReserved ||
          guideSnapshotActive(current.guide) ||
          unlockIdleGuideSuppressedThisSession() ||
          sessionTutorialsPaused() ||
          loadGuidance().tours.includes(GOAL_ID)
        ) {
          return;
        }
        popped.current = true;
        // A rejected start must not stick for the session, and must not be
        // an unhandled rejection. Suppression follows a start that fulfills.
        void support
          .startGuide(source, "authored")
          .then(() => {
            suppressUnlockIdleGuideSession();
          })
          .catch(() => {
            popped.current = false;
          });
      }, unlockIdleGuideDelayMs());
    };

    const onInteract = () => {
      if (popped.current) suppressUnlockIdleGuideSession();
      schedule();
    };

    for (const type of ["pointerdown", "keydown", "touchstart"] as const) {
      window.addEventListener(type, onInteract, { passive: true });
    }
    schedule();

    return () => {
      clearTimeout(timer);
      for (const type of ["pointerdown", "keydown", "touchstart"] as const) {
        window.removeEventListener(type, onInteract);
      }
    };
  }, [busy, enabled, occupied, route, support]);
}
