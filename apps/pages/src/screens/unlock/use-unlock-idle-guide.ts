import { loadGuidance } from "@opensesame/app-core/lib/guidance.js";
import { sessionTutorialsPaused } from "@opensesame/app-core/lib/tutorial-queue.js";
import { GATE_GOALS } from "@opensesame/app-core/tutorial/registry/gate-goals.js";
import { useEffect, useRef } from "react";
import { guideSnapshotActive } from "../../tutorial/guide-snapshot-active.js";
import { useSupport } from "../../tutorial/session-provider.js";

const IDLE_MS = 9_000;
const GOAL_ID = "gate.unlock.idle";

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
export function useUnlockIdleGuide({
  enabled,
  busy,
}: {
  enabled: boolean;
  busy: boolean;
}) {
  const { view, support } = useSupport();
  const popped = useRef(false);

  useEffect(() => {
    if (!enabled || busy) return;
    if (sessionTutorialsPaused()) return;
    if (view.open) return;
    if (view.guideReserved) return;
    if (guideSnapshotActive(view.guide)) return;
    if (unlockIdleGuideSuppressedThisSession()) return;
    if (loadGuidance().tours.includes(GOAL_ID)) return;
    const route = view.route;
    if (route !== "/unlock/form" && route !== "/unlock/passkey") return;
    const source = idleGuideSource();
    if (!source) return;

    let timer: ReturnType<typeof setTimeout>;

    const schedule = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        const current = support.view();
        if (
          current.open ||
          current.guideReserved ||
          guideSnapshotActive(current.guide) ||
          unlockIdleGuideSuppressedThisSession()
        ) {
          return;
        }
        popped.current = true;
        suppressUnlockIdleGuideSession();
        void support.startGuide(source, "authored");
      }, IDLE_MS);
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
  }, [busy, enabled, support, view]);
}