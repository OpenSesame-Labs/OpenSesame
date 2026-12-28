/**
 * Check for a newer app shell and start downloading it.
 *
 * An installed PWA otherwise only rechecks the service worker on a cold
 * navigation (or on the browser's own interval). Unlock is the moment a
 * person is waiting with the vault sealed — start the fetch then so a
 * newer shell is installing before they open it. The worker calls
 * `skipWaiting` at install (`src/sw/core.ts`), so a changed script activates
 * as soon as it has saved the shell, and the worker controller
 * (`lib/capabilities/worker-controller.ts`) reloads the page on
 * `controllerchange`. This probe asks the current registration only — it
 * never registers a script, and which script is registered is the
 * controller's decision from the effective plan.
 */

import { serviceWorkerNetwork } from "@opensesame/app-core/lib/network-boot.js";
import { overlapCast } from "@opensesame/os-domain";

function serviceWorkerContainerDefault(): ServiceWorkerContainer | null {
  const scope: { navigator?: { serviceWorker?: ServiceWorkerContainer } } =
    overlapCast(globalThis);
  return scope.navigator?.serviceWorker ?? null;
}

export const pwaUpdateSeams = {
  serviceWorkerContainer: serviceWorkerContainerDefault,
};

let checking: Promise<boolean> | undefined;

/**
 * Probe the registered service worker for an update. A changed worker
 * script begins installing (and saving its shell). Resolves
 * `true` when a registration was asked to update, `false` when there is
 * no worker or the check could not run (offline, unsupported).
 */
export function checkForAppUpdate(): Promise<boolean> {
  // Boot and the unlock screen can ask during the same navigation.
  checking ??= updateRegistration().finally(() => {
    checking = undefined;
  });
  return checking;
}

async function updateRegistration(): Promise<boolean> {
  const container = pwaUpdateSeams.serviceWorkerContainer();
  if (!container) return false;
  try {
    const registration = await container.getRegistration();
    if (!registration) return false;
    await serviceWorkerNetwork.updateServiceWorker(registration);
    return true;
  } catch {
    return false;
  }
}
