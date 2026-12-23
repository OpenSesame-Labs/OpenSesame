/**
 * Whether the plan is still coming up.
 *
 * An approved capability registers its routes, sections and commands when
 * its module activates, which happens after the plan resolves. So there is
 * a window in which the router can match a path the installation genuinely
 * has and find nothing registered for it — and a decision taken in that
 * window is the wrong one. A cold deep link is exactly that case: the
 * browser-local consent popup opens straight at `/identity/authorize`, the
 * route's owner had not activated yet, and the fallback redirected the
 * popup to the vault, which ends the sign-in it was opened to complete.
 *
 * `approved-not-loaded`, `cached-offline` (the same, with its code saved for
 * offline use) and `loading` are the lifecycles that say "this one is still
 * on its way", and only while the change coordinator has not finished this
 * generation's activation pass. A capability with no page module never leaves
 * `approved-not-loaded`, and one whose module failed goes back to it, so once
 * the pass is over neither may hold the door open: a path nothing registered
 * would stay a blank page for good.
 */

import type {
  CapabilityId,
  CapabilityLifecycle,
  EffectivePlan,
} from "@opensesame/capability-composition";
import { modularApproved } from "./change.js";

const PENDING: readonly CapabilityLifecycle[] = [
  "approved-not-loaded",
  "cached-offline",
  "loading",
];

export function planIsSettling(
  snapshot: {
    generation: number;
    plan: EffectivePlan | null;
    lifecycle: Readonly<Partial<Record<CapabilityId, CapabilityLifecycle>>>;
  },
  /** The last generation whose activation pass finished (`change.ts`). */
  activatedGeneration: number,
): boolean {
  if (!snapshot.plan || activatedGeneration === snapshot.generation)
    return false;
  return modularApproved(snapshot.plan).some((id) => {
    const state = snapshot.lifecycle[id];
    return state !== undefined && PENDING.includes(state);
  });
}
