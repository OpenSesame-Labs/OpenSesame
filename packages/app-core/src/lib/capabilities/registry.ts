/**
 * Contribution registry (ownership.md §4.2): what approved modules add to
 * the shell — sections, routes, settings categories, commands, tools.
 *
 * Every registration is fenced by generation. Reads answer only entries
 * registered under the store's *current* generation, so a bump makes every
 * older contribution vanish before its module has been disposed; and a
 * registrar refuses a lease that is stale, unbound, or bound to a capability
 * the current plan does not approve. Entries are sorted by `order`, then by
 * their id, so two builds with the same plan draw the same shell.
 */

import type {
  ActivationLease,
  CapabilityId,
  ContributionKind,
  RegistrationHandle,
} from "@opensesame/capability-composition";
import { isString } from "@opensesame/os-domain";
import { leaseIsCurrent } from "./lease.js";
import {
  CapabilityDenied,
  type ContributionEntry,
} from "./runtime-contract.js";
import { compositionStore } from "./store.js";

type Entry = ContributionEntry<ContributionKind>;

type Registration = Readonly<{
  token: number;
  kind: ContributionKind;
  capability: CapabilityId;
  generation: number;
  lease: ActivationLease;
  entry: Entry;
}>;

const registrations = new Map<number, Registration>();
const leaseCapability = new WeakMap<ActivationLease, CapabilityId>();
const listeners = new Set<() => void>();
const cache = new Map<
  ContributionKind,
  { generation: number; entries: readonly Entry[] }
>();
let generation = compositionStore.getSnapshot().generation;
let nextToken = 1;
const EMPTY: readonly Entry[] = Object.freeze([]);

function notify(kind?: ContributionKind): void {
  if (kind) cache.delete(kind);
  else cache.clear();
  for (const listener of listeners) listener();
}

// A generation bump changes what `contributions()` answers even when no
// registration moved, so readers follow the store as well as the registry.
compositionStore.subscribe(() => {
  const current = compositionStore.getSnapshot().generation;
  if (generation === current) return;
  generation = current;
  notify();
});

/** Loader-only: name the capability a (child) lease acts for. */
export function bindLeaseToCapability(
  lease: ActivationLease,
  capability: CapabilityId,
): void {
  leaseCapability.set(lease, capability);
}

/** The capability a lease was bound to, if any. */
export function leaseCapabilityOf(lease: ActivationLease): CapabilityId | null {
  return leaseCapability.get(lease) ?? null;
}

function entryKey(entry: Entry): string {
  if ("id" in entry && isString(entry.id)) return entry.id;
  if ("path" in entry && isString(entry.path)) return entry.path;
  if ("key" in entry && isString(entry.key)) return entry.key;
  if ("name" in entry && isString(entry.name)) return entry.name;
  return "kind" in entry && isString(entry.kind) ? entry.kind : "";
}

function entryOrder(entry: Entry): number {
  const order = "order" in entry ? entry.order : 0;
  return order !== undefined && Number.isFinite(order) ? order : 0;
}

function compareEntries(a: Entry, b: Entry): number {
  const byOrder = entryOrder(a) - entryOrder(b);
  if (byOrder !== 0) return byOrder;
  const ka = entryKey(a);
  const kb = entryKey(b);
  return ka < kb ? -1 : ka > kb ? 1 : 0;
}

export function registerContribution<K extends ContributionKind>(
  kind: K,
  entry: ContributionEntry<K>,
  lease: ActivationLease,
): RegistrationHandle {
  const snapshot = compositionStore.getSnapshot();
  if (!leaseIsCurrent(lease, snapshot.generation)) {
    throw new CapabilityDenied("STALE_LEASE", kind);
  }
  const capability = leaseCapability.get(lease);
  if (!capability) throw new CapabilityDenied("LEASE_UNBOUND", kind);
  if (!snapshot.plan?.approvedCapabilities.includes(capability)) {
    throw new CapabilityDenied("NOT_APPROVED", capability);
  }
  const token = nextToken++;
  registrations.set(token, {
    token,
    kind,
    capability,
    generation: lease.generation,
    lease,
    entry,
  });
  notify(kind);
  const revoke = () => {
    if (registrations.delete(token)) notify(kind);
  };
  lease.signal.addEventListener("abort", revoke, { once: true });
  return { kind, capability, generation: lease.generation, revoke };
}

/** Drop every registration made under `generation` (or older). Idempotent. */
export function revokeGeneration(generation: number): void {
  let changed = false;
  for (const [token, registration] of registrations) {
    if (registration.generation <= generation) {
      registrations.delete(token);
      changed = true;
    }
  }
  if (changed) notify();
}

/** Current-generation entries of one kind, sorted; referentially stable until that kind changes. */
export function contributions<K extends ContributionKind>(
  kind: K,
): readonly ContributionEntry<K>[] {
  const current = compositionStore.getSnapshot().generation;
  const cached = cache.get(kind);
  if (cached?.generation === current) {
    // SAFETY: the cache key matches the kind checked by the filter below.
    return cached.entries as readonly ContributionEntry<K>[];
  }
  const entries = [...registrations.values()]
    .filter((r) => r.kind === kind && r.generation === current)
    .map((r) => r.entry)
    .sort(compareEntries);
  const stable = entries.length === 0 ? EMPTY : Object.freeze(entries);
  cache.set(kind, { generation: current, entries: stable });
  // SAFETY: the registration contract pairs each kind with its entry type.
  return stable as readonly ContributionEntry<K>[];
}

/** Who registered a live entry, and under which lease. */
export type LiveRegistration<K extends ContributionKind> = Readonly<{
  capability: CapabilityId;
  lease: ActivationLease;
  entry: ContributionEntry<K>;
}>;

/**
 * The current-generation registrations of `kind` whose entry `match`es —
 * what a dispatch gate resolves authority from (`dispatch.ts`). Entries of
 * an older generation are never answered, so a superseded registration
 * cannot vouch for a call even before its module is disposed.
 */
export function liveRegistrations<K extends ContributionKind>(
  kind: K,
  match: (entry: ContributionEntry<K>) => boolean,
): readonly LiveRegistration<K>[] {
  const current = compositionStore.getSnapshot().generation;
  const out: LiveRegistration<K>[] = [];
  for (const r of registrations.values()) {
    if (r.kind !== kind || r.generation !== current) continue;
    // Only `registerContribution<K>` writes `registrations`, typed on entry.
    // SAFETY: the kind check above established it went in as ContributionEntry<K>.
    const entry = r.entry as ContributionEntry<K>;
    if (match(entry))
      out.push({ capability: r.capability, lease: r.lease, entry });
  }
  return out;
}

export function subscribeRegistry(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Test-only: forget every registration. */
export function resetRegistryForTest(): void {
  registrations.clear();
  notify();
}
