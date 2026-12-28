/**
 * The ambient single sign-on seam (ADR 0130 §4).
 *
 * Core federation, sign-out and the return screen need four things from
 * ambient SSO, and none of them may put `lib/ambient-auth/**` — and through
 * it the Entra SDK — into the entry graph of a deployment that did not
 * select the capability. So core calls through this record, whose defaults
 * describe an installation with ambient SSO off: nothing is auto-signed-in,
 * so there is no auto-auth to suppress, no transaction to cancel and no
 * ambient return to apply.
 *
 * `apps/pages/src/modules/identity.ambient-sso/runtime.ts` installs the real
 * implementations when the capability activates and restores these defaults
 * when its lease ends. Nothing here imports an implementation; a type-only
 * import erases at build and carries no module edge.
 */

import {
  type BoundaryValue,
  isJsonObject,
  overlapCast,
} from "@opensesame/os-domain";
import { maybeLocalStore } from "../ports.js";
import type { AuthenticationIntent } from "./ambient-auth/types.js";
import type { CompletedSignIn } from "./federation.js";

export type AmbientReturnResult = { returnTo?: string };

/** A completed sign-in whose saved intent was the ambient one. */
export type AmbientCompleted = CompletedSignIn & {
  intent: Extract<AuthenticationIntent, { kind: "ambient" }>;
};

export type AmbientAuthSeams = {
  /** Auto sign-in is fenced off after a local sign-out. */
  autoAuthSuppressed: () => boolean;
  /** Lift that fence: the person asked for a sign-in themselves. */
  clearAutoAuthSuppression: () => void;
  /** Raise it, so the next boot does not sign them straight back in. */
  fenceLocalSignOut: () => void;
  /** Abandon every ambient transaction still in flight. */
  cancelAllTransactions: () => void;
  /** Settle a return the ambient road started. */
  applyAmbientReturn: (
    result: AmbientCompleted,
  ) => Promise<AmbientReturnResult>;
  /**
   * Finish an ambient callback when this search is one. Null when it is
   * not, or when the capability is not selected.
   */
  completeIfPresent: (search: string) => Promise<CompletedSignIn | null>;
};

/**
 * How long a return waits for the capability to install its seams. The
 * return screen runs as soon as the shell mounts, and the module arrives
 * through the loader after boot — and is disposed and activated again on
 * every plan generation — so an ambient return can land while the seams
 * are still off. Dropping it there lost a verified sign-in: no session, no
 * banner. Past this bound the capability is taken to be absent.
 */
export const AMBIENT_INSTALL_WAIT_MS = 10_000;

type Installed = { ready: Promise<void>; resolve: () => void };

function pending(): Installed {
  let resolve = () => {};
  const ready = new Promise<void>((done) => {
    resolve = done;
  });
  return { ready, resolve };
}

let installed = pending();

/**
 * Whether the current plan approves ambient SSO. The composition store
 * writes this. Reading the store from here would cycle back through
 * federation, which is what calls this seam.
 */
let ambientSsoApproved = false;

export function noteAmbientSsoApproved(approved: boolean): void {
  ambientSsoApproved = approved;
}

export const ambientSeamTimers = {
  wait: (ms: number): Promise<void> =>
    new Promise((done) => setTimeout(done, ms)),
};

/**
 * An ambient return that arrives before the capability is installed waits
 * for it, then settles through the real implementation; a build without
 * the capability never started an ambient intent, and after the bound this
 * settles as nothing to apply.
 */
async function applyWhenInstalled(
  result: AmbientCompleted,
): Promise<AmbientReturnResult> {
  await Promise.race([
    installed.ready,
    ambientSeamTimers.wait(AMBIENT_INSTALL_WAIT_MS),
  ]);
  if (ambientAuthSeams.applyAmbientReturn === applyWhenInstalled) return {};
  return ambientAuthSeams.applyAmbientReturn(result);
}

/**
 * An ambient callback that arrives before the capability is installed waits
 * for it. A plan that did not select ambient SSO answers immediately, so an
 * ordinary sign-in return does not sit out the install bound.
 */
async function completeWhenInstalled(
  search: string,
): Promise<CompletedSignIn | null> {
  if (!ambientSsoApproved) return null;
  await Promise.race([
    installed.ready,
    ambientSeamTimers.wait(AMBIENT_INSTALL_WAIT_MS),
  ]);
  if (ambientAuthSeams.completeIfPresent === completeWhenInstalled) return null;
  return ambientAuthSeams.completeIfPresent(search);
}

const OFF: AmbientAuthSeams = {
  autoAuthSuppressed: () => false,
  clearAutoAuthSuppression: () => {},
  fenceLocalSignOut: () => {},
  cancelAllTransactions: () => {},
  applyAmbientReturn: applyWhenInstalled,
  completeIfPresent: completeWhenInstalled,
};

export const ambientAuthSeams: AmbientAuthSeams = { ...OFF };

/** The capability's activate installs its implementations here. */
export function installAmbientAuthSeams(
  implementation: AmbientAuthSeams,
): void {
  Object.assign(ambientAuthSeams, implementation);
  installed.resolve();
}

/** Restores the defaults; the module's dispose calls this. */
export function resetAmbientAuthSeams(): void {
  Object.assign(ambientAuthSeams, OFF);
  installed = pending();
}

/**
 * Whether a saved intent is the ambient one. Pure, and deliberately here
 * rather than in the capability's own tree: the return screen has to ask
 * the question before it knows whether the capability is even present.
 */
export function isAmbientIntent(
  intent: AuthenticationIntent | undefined,
): intent is Extract<AuthenticationIntent, { kind: "ambient" }> {
  return intent?.kind === "ambient";
}

export const USER_AMBIENT_PREFERENCE_KEY = "opensesame:ambient-auth:preference";

export function readUserAmbientPreference(): BoundaryValue | null {
  try {
    const raw = maybeLocalStore()?.getItem(USER_AMBIENT_PREFERENCE_KEY);
    if (!raw) return null;
    return overlapCast(JSON.parse(raw));
  } catch {
    return null;
  }
}

/** A loading hint only. The approved provider still evaluates full eligibility. */
export function ambientBootRequested(deployment: BoundaryValue): boolean {
  if (isJsonObject(deployment) && deployment.mode === "deployment-selected")
    return true;
  const local = readUserAmbientPreference();
  return isJsonObject(local) && local.mode === "returning-opt-in";
}
