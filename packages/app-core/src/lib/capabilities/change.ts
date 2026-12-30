/**
 * The change coordinator (ownership.md §3, S19): the one controller that
 * turns a resolved plan into running code and a superseded plan into
 * disposed code.
 *
 * It follows the store. When the generation moves it first deactivates the
 * previous generation — handles disposed, registrations revoked — and only
 * then activates every approved modular capability under the new lease,
 * one at a time, re-checking the lease between each. Transitions are
 * serialized on one promise chain so a burst of bumps cannot interleave an
 * activation with the disposal that should have preceded it.
 */

import type {
  CapabilityId,
  EffectivePlan,
} from "@opensesame/capability-composition";
import { vaultStore } from "../vault/store.js";
import { vaultIdOf } from "./invalidation.js";
import { leaseIsCurrent } from "./lease.js";
import {
  activateApprovedCapability,
  deactivateGeneration,
  loadApprovedModule,
  loaderSeams,
} from "./loader.js";
import { contributions } from "./registry.js";
import { isCapabilityDenied } from "./runtime-contract.js";
import type { CompositionStore } from "./store.js";

/**
 * Approved capabilities the loader has to activate: every one that owns a
 * page module in this plan — the optional tier and the always-on core
 * (`alwaysOn` in `descriptor.ts`). Always-on first, so the functions every
 * installation has arrive before the ones it chose. A core capability with
 * no module is statically linked and has nothing to activate.
 */
export function modularApproved(plan: EffectivePlan): CapabilityId[] {
  const owns = (id: CapabilityId) =>
    plan.approvedModules.some(
      (module) => module.startsWith(`${id}/`) && !module.endsWith("/worker"),
    );
  const approved = plan.approvedCapabilities.filter(owns);
  const tier = (id: CapabilityId) => plan.capabilities[id]?.tier;
  return [
    ...approved.filter((id) => tier(id) === "core"),
    ...approved.filter((id) => tier(id) !== "core"),
  ];
}

function readVaultContext() {
  const state = vaultStore.getSnapshot();
  return { tomb: vaultIdOf(state), guest: state.guest };
}

const startedJobs = new WeakSet<object>();

function startBackgroundJobs(signal: AbortSignal): void {
  for (const job of contributions("background-job")) {
    if (startedJobs.has(job)) continue;
    startedJobs.add(job);
    try {
      job.start(signal);
    } catch {
      // A job that throws on start is a job that did not start.
    }
  }
}

export const changeSeams = {
  activateApprovedCapability,
  deactivateGeneration,
  loadApprovedModule,
};

/**
 * The last generation whose activation pass finished: its predecessor's
 * registrations revoked and every approved modular capability activated or
 * refused. Until the current generation is here, what the registry holds is
 * either the superseded generation's (about to be revoked) or a partial set
 * — so a surface that mounts from it is torn down moments later. The shell
 * waits for this after an unlock (`bindings/shell-ready.ts`), which is what
 * keeps a consent popup's channel from being closed by its own unlock.
 */
let activated = -1;
const activatedListeners = new Set<() => void>();

export function activatedGeneration(): number {
  return activated;
}

export function subscribeActivated(listener: () => void): () => void {
  activatedListeners.add(listener);
  return () => {
    activatedListeners.delete(listener);
  };
}

function markActivated(generation: number): void {
  activated = generation;
  for (const listener of [...activatedListeners]) listener();
}

/**
 * Drive activation for the store's current lease and deactivation on every
 * generation bump. Returns a stop function that disposes the last generation.
 */
export function activatePlan(
  store: CompositionStore,
  stage?: { first: CapabilityId; resume: Promise<void> },
): () => void {
  let limited = stage !== undefined;
  let activeGeneration = -1;
  let stopped = false;
  let queue: Promise<void> = Promise.resolve();
  loaderSeams.vaultContext = readVaultContext;

  // Resume on the same lease without running the boot job twice.
  function selected(id: CapabilityId, early: boolean, resuming: boolean) {
    if (early) return id === stage?.first;
    return !resuming || id !== stage?.first;
  }

  const transition = async (
    generation: number,
    previous: number,
    early: boolean,
  ) => {
    if (previous >= 0 && previous !== generation)
      await changeSeams.deactivateGeneration(previous);
    if (stopped || store.getSnapshot().generation !== generation) return;
    const plan = store.getSnapshot().plan;
    if (!plan) return;
    const lease = store.currentLease();
    const ids = modularApproved(plan).filter((id) =>
      selected(id, early, previous === generation),
    );
    // Overlap imports for this pass only. The loader checks the lease and
    // shares pending imports. Activation still runs in plan order and owns
    // retries, diagnostics, and registration under each child lease.
    for (const module of plan.approvedModules) {
      if (module.endsWith("/worker")) continue;
      if (!ids.some((id) => module.startsWith(`${id}/`))) continue;
      void changeSeams.loadApprovedModule(module, lease).catch(() => undefined);
    }
    for (const id of ids) {
      if (!leaseIsCurrent(lease, store.getSnapshot().generation)) return;
      try {
        await changeSeams.activateApprovedCapability(id, lease);
      } catch (error) {
        store.note(
          `activate ${id}: ${isCapabilityDenied(error) ? error.code : "failed"}`,
        );
      }
    }
    if (leaseIsCurrent(lease, store.getSnapshot().generation)) {
      startBackgroundJobs(lease.signal);
      if (!early) markActivated(generation);
    }
  };

  const follow = (resume = false) => {
    const snapshot = store.getSnapshot();
    if (
      stopped ||
      !snapshot.plan ||
      (!resume && snapshot.generation === activeGeneration)
    )
      return;
    const previous = activeGeneration;
    activeGeneration = snapshot.generation;
    const early = limited;
    queue = queue
      .then(() => transition(snapshot.generation, previous, early))
      .catch(() => undefined);
  };

  // A held plan still follows revocations immediately. Never block the queue
  // on user interaction, even if the application closes before resuming.
  const unsubscribe = store.subscribe(() => follow());
  void stage?.resume.then(() => {
    limited = false;
    follow(true);
  });
  follow();
  return () => {
    stopped = true;
    unsubscribe();
    const last = activeGeneration;
    activeGeneration = -1;
    if (last >= 0)
      queue = queue.then(() => changeSeams.deactivateGeneration(last));
  };
}
