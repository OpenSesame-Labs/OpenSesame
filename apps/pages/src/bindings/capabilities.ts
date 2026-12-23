/**
 * React hooks over the capability composition: the store's snapshot, the
 * advisory OpenFeature read and the offline worker's status. Each is a
 * `useSyncExternalStore` over a subscribe/read pair the core exports
 * (ADR 0133 §1).
 *
 * `useComposition` and `useCompositionContributions` read through the
 * composition seam (`lib/configuration/capabilities-ports.ts`), so a suite
 * that replaces the seam with its double drives these hooks too.
 */

import {
  activatedGeneration,
  subscribeActivated,
} from "@opensesame/app-core/lib/capabilities/change.js";
import {
  capabilityEnabled,
  subscribeCapabilityFlags,
} from "@opensesame/app-core/lib/capabilities/openfeature-consumer.js";
import type { ContributionEntry } from "@opensesame/app-core/lib/capabilities/runtime-contract.js";
import { planIsSettling } from "@opensesame/app-core/lib/capabilities/settling.js";
import type { CompositionSnapshot } from "@opensesame/app-core/lib/capabilities/store-types.js";
import {
  type WorkerStatus,
  subscribeWorkerStatus,
  workerStatus,
} from "@opensesame/app-core/lib/capabilities/worker-controller.js";
import { capabilityPorts } from "@opensesame/app-core/lib/configuration/capabilities-ports.js";
import type {
  CapabilityId,
  CapabilityState,
  ContributionKind,
} from "@opensesame/capability-composition";
import { useMemo, useSyncExternalStore } from "react";

export function useComposition(): CompositionSnapshot {
  return useSyncExternalStore(
    capabilityPorts.compositionStore.subscribe,
    capabilityPorts.compositionStore.getSnapshot,
    capabilityPorts.compositionStore.getSnapshot,
  );
}

export const planSettlingSeams = {
  useComposition,
  activatedGeneration,
  subscribeActivated,
};

const subscribePass = (listener: () => void) =>
  planSettlingSeams.subscribeActivated(listener);
const readPass = () => planSettlingSeams.activatedGeneration();

/**
 * Whether routes and rail sections are still arriving for the current plan.
 *
 * Every change of plan revokes what the last one registered and activates the
 * approved modules again, so for a moment a path the installation has is
 * matched by nothing. Whoever decides where a person goes from "nothing
 * matches" waits for this to be false first.
 */
export function usePlanSettling(): boolean {
  const snapshot = planSettlingSeams.useComposition();
  const activated = useSyncExternalStore(subscribePass, readPass, readPass);
  return planIsSettling(snapshot, activated);
}

export function useCapability(id: CapabilityId): CapabilityState | null {
  const snapshot = useComposition();
  return snapshot.plan?.capabilities[id] ?? null;
}

/** The seam's contributions of `kind`, re-read when its source moves. */
export function useCompositionContributions<K extends ContributionKind>(
  kind: K,
): readonly ContributionEntry<K>[] {
  const version = useSyncExternalStore(
    capabilityPorts.contributionSource.subscribe,
    () => capabilityPorts.contributionSource.version(kind),
    () => capabilityPorts.contributionSource.version(kind),
  );
  // `version` is the cache key: the source answers anew only when it moves.
  // biome-ignore lint/correctness/useExhaustiveDependencies: version is the read's cache key
  return useMemo(
    () => capabilityPorts.contributionSource.read(kind),
    [kind, version],
  );
}

/** React binding of `capabilityEnabled`; re-renders on provider events. */
export function useCapabilityFlag(id: CapabilityId): boolean {
  return useSyncExternalStore(
    subscribeCapabilityFlags,
    () => capabilityEnabled(id),
    () => false,
  );
}

export function useWorkerStatus(): WorkerStatus {
  return useSyncExternalStore(
    subscribeWorkerStatus,
    workerStatus,
    workerStatus,
  );
}
