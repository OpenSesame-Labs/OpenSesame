/**
 * Asking for a worker again, and coming back to one that was given up on.
 *
 * A replacement the browser leaves waiting is asked for under a fresh script
 * URL (`worker/activation.ts`). When that gives up at the bound, the waiting
 * worker is still in the registration, and the scope must not then count as
 * settled for the life of the page: a waiting replacement of the required
 * script, while another variant is active, is a transition that did not
 * finish. The controller tries it again, a few times, further apart each time.
 *
 * An ordinary release is replaced by the same script, and the browser can
 * leave that one waiting just the same: any fetch that restarts the old worker
 * as it is being stopped does it, and one tab is enough. Nothing the page did
 * started that install (`registration.update()`, or the browser's own check),
 * so the page follows the registration and gives it the same cure.
 */

import { becomesActive } from "./activation.js";
import { currentRegistration, register } from "./registration.js";
import {
  sameScript,
  scriptUrlAttempt,
  workerControllerSeams,
} from "./seams.js";
import { state } from "./state.js";

/** How long after giving up the controller looks again, then again, then last. */
export const RECOVERY_BACKOFF_MS = [30_000, 120_000, 600_000] as const;

/** The counter in a script URL's `r` query: how many times it was asked for. */
function attemptOf(scriptUrl: string | null | undefined): number {
  if (!scriptUrl) return 0;
  try {
    const n = Number(new URL(scriptUrl).searchParams.get("r"));
    return Number.isInteger(n) && n > 0 ? n : 0;
  } catch {
    return 0;
  }
}

/** The highest attempt any worker of the registration was asked for under. */
export function newestAttempt(
  registration: ServiceWorkerRegistration | undefined,
): number {
  const workers = [
    registration?.installing,
    registration?.waiting,
    registration?.active,
  ];
  return Math.max(state.asked, ...workers.map((w) => attemptOf(w?.scriptURL)));
}

/** The next fresh URL for `scriptUrl`: never one a worker already holds. */
export function freshScriptUrl(
  registration: ServiceWorkerRegistration | undefined,
  scriptUrl: string,
): string {
  state.asked = newestAttempt(registration) + 1;
  return scriptUrlAttempt(scriptUrl, state.asked);
}

/**
 * Whether the registration holds a replacement of the required script that
 * installed and never took the scope, with another script (or none) active.
 */
export function stuckWaiting(
  registration: ServiceWorkerRegistration | undefined,
  requiredUrl: string,
): boolean {
  const waiting = registration?.waiting;
  if (!waiting || !sameScript(waiting.scriptURL, requiredUrl)) return false;
  return !sameScript(registration?.active?.scriptURL ?? null, requiredUrl);
}

/** A recovery attempt is allowed: the page has not used them all. */
export function takeRecoveryTurn(): boolean {
  if (state.recoveries >= RECOVERY_BACKOFF_MS.length) return false;
  state.recoveries += 1;
  return true;
}

/**
 * Look again after a delay that grows with each recovery, once the controller
 * has given up. One timer at a time; none when the attempts are used up.
 */
export function scheduleRecheck(rerun: () => void): void {
  state.recheckCancel?.();
  state.recheckCancel = null;
  const wait = RECOVERY_BACKOFF_MS[state.recoveries];
  if (wait === undefined) return;
  state.recheckCancel = workerControllerSeams.later(() => {
    state.recheckCancel = null;
    rerun();
  }, wait);
}

/** Ask for the same script again under a fresh URL (`worker/activation.ts`). */
export function askAgain(container: ServiceWorkerContainer, scriptUrl: string) {
  return async () =>
    register(
      container,
      freshScriptUrl(await currentRegistration(container), scriptUrl),
    );
}

/** The script of a newer release on its way to replace the same script. */
function arrivingRelease(
  registration: ServiceWorkerRegistration | undefined,
): string | null {
  const active = registration?.active?.scriptURL ?? null;
  const next = registration?.installing ?? registration?.waiting ?? null;
  return next && sameScript(next.scriptURL, active) ? next.scriptURL : null;
}

/** See an arriving release through to activation, or look again later. */
async function landRelease(container: ServiceWorkerContainer): Promise<void> {
  if (state.landingRelease) return;
  state.landingRelease = true;
  try {
    const registration = await currentRegistration(container);
    const script = arrivingRelease(registration);
    if (!registration || !script) return;
    if (await becomesActive(registration, script, askAgain(container, script)))
      return;
    if (!arrivingRelease(await currentRegistration(container))) return;
    scheduleRecheck(() => {
      if (takeRecoveryTurn()) void landRelease(container);
    });
  } finally {
    state.landingRelease = false;
  }
}

/**
 * Follow the registration this page runs under, so a release that arrives, or
 * was already left waiting when the page loaded, takes the scope.
 */
export async function followReleases(
  container: ServiceWorkerContainer,
): Promise<void> {
  const registration = await currentRegistration(container);
  if (!registration) return;
  if (state.followed !== registration) {
    state.followed = registration;
    registration.addEventListener("updatefound", () => {
      void landRelease(container);
    });
  }
  void landRelease(container);
}
