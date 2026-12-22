/**
 * The one live session this tab hosts, and the one it has joined
 * (ADR 0150 §2).
 *
 * They live here rather than in the capability module's activation: a
 * module is disposed and activated again on every lock, unlock and consent
 * commit, and a joiner mid-session must not be dropped because the page
 * re-planned. A hosted session is different on purpose — locking the vault
 * ends it, because the vault it reads from is gone.
 *
 * What does end both, hosted and joined, is the capability going away: the
 * page's resolved plan no longer approves `sharing.live` — an operator
 * withdrew it, or the person switched it off. The UI is gone by then, and a
 * peer connection, carrier sockets and a polling loop must not outlive it.
 * A re-plan that still approves it (a lock, an unlock, a consent commit)
 * changes nothing here (ADR 0150 §7).
 */

import { name } from "@gdp-ts/core";
import {
  type EffectivePlan,
  capabilityState,
} from "@opensesame/capability-composition";
import type { VaultItem } from "@opensesame/vault-core";
import { compositionStore } from "../capabilities/store.js";
import { persistedRestoreRefuses } from "../document-lifecycle.js";
import { revokeSharesForSession } from "../local-share-grants.js";
import { systemShareWrite } from "../proofs/share-write.js";
import { noteLiveSessionEnded } from "../sharing-receipts.js";
import { vaultStore } from "../vault/store.js";
import { planRefusal } from "./carrier-policy.js";
import { LiveGuest } from "./guest.js";
import type { HostState, LiveHost } from "./host.js";
import { watchDocumentLifecycle } from "./lifecycle-watch.js";
import {
  LIVE_VAULT_LOCKED_TRAY,
  reportLiveOutcome,
} from "./outcome-notices.js";
import { DIRECT_ROUTING, type PeerRouting } from "./p2p.js";
import type { Rendezvous } from "./rendezvous.js";
import { NO_ROUTES, linkRoutes } from "./routes.js";
import { type RelaySource, buildLiveHost } from "./session-build-host.js";
import { guestCarriersFor, openCarriers, poster } from "./session-carriers.js";
import { prepareJoinTrust } from "./session-trust.js";
import type { HostInput, JoinInput } from "./session-types.js";
import type { CarrierSpec } from "./transport.js";

export type { HostInput, JoinInput } from "./session-types.js";

type LiveSessionSeams = {
  items: () => readonly VaultItem[];
  onLock: (handler: () => void) => () => void;
  onHostState: ((state: HostState) => void) | null;
  onHostingEnded: (() => void) | null;
  plan: () => EffectivePlan | null;
  onPlan: (handler: () => void) => () => void;
};

export const liveSeams: LiveSessionSeams = {
  items: (): readonly VaultItem[] => vaultStore.getSnapshot().items,
  onLock: (handler: () => void): (() => void) => vaultStore.onLock(handler),
  /** Tray/UI when the hosted session's guest list changes (Pages sets this). */
  onHostState: null,
  /** Clear host-only tray rows when hosting ends (Pages sets this). */
  onHostingEnded: null,
  /** The page's resolved plan; null until the composition store has one. */
  plan: (): EffectivePlan | null => compositionStore.getSnapshot().plan,
  /** Hear the composition store publish, on every re-plan and activity note. */
  onPlan: (handler: () => void): (() => void) =>
    compositionStore.subscribe(handler),
};

const CAPABILITY = "sharing.live";

/** Whether a resolved plan approves Live sessions. */
export function planApprovesLive(plan: EffectivePlan): boolean {
  return capabilityState(plan, CAPABILITY)?.approved === true;
}

let host: LiveHost | null = null;
let hostCarriers: Rendezvous | null = null;
let stopLockWatch: (() => void) | null = null;
let guest: LiveGuest | null = null;
let guestCarriers: Rendezvous | null = null;
let stopPlanWatch: (() => void) | null = null;

/**
 * While a session stands, end both when a resolved plan does not approve
 * Live sessions. A plan not yet resolved says nothing either way.
 */
function watchPlan(): void {
  stopPlanWatch ??= liveSeams.onPlan(holdToPlan);
  holdToPlan();
}

/**
 * Hold a standing session to the plan as it is now: ended when Live sessions
 * is no longer approved, and — still approved — each carrier the new network
 * policy no longer allows closed (a socket stays open until someone shuts it,
 * so a changed policy would otherwise never reach it).
 */
function holdToPlan(): void {
  const plan = liveSeams.plan();
  if (plan === null) return;
  if (!planApprovesLive(plan)) {
    endHosting();
    leaveLive();
    return;
  }
  const allowed = (spec: CarrierSpec): boolean =>
    planRefusal(spec, plan) === null;
  hostCarriers?.enforce(allowed);
  guestCarriers?.enforce(allowed);
}

function unwatchPlanIfIdle(): void {
  if (host || guest) return;
  stopPlanWatch?.();
  stopPlanWatch = null;
}

const listeners = new Set<() => void>();

function changed(): void {
  for (const listener of listeners) listener();
}

/** Hear when the hosted or joined session is replaced or cleared. */
export function onLiveSessionChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function authorityStands(): boolean {
  return host !== null || guest !== null;
}

function dropAuthority(): void {
  endHosting();
  leaveLive();
}

/** The document navigated away, so a frozen copy must not still be hosting. */
export function noteDocumentLeft(): void {
  if (authorityStands()) dropAuthority();
}

/** A persisted pageshow refuses authority that was live when the document froze. */
export function notePersistedRestore(persisted: boolean): void {
  if (persistedRestoreRefuses({ persisted, hadAuthority: authorityStands() })) {
    dropAuthority();
  }
}

function armRestoreGuard(): void {
  watchDocumentLifecycle(noteDocumentLeft, notePersistedRestore);
}

/**
 * Start hosting; any session this tab was hosting ends first.
 *
 * The lock watch is registered before anything is awaited: building a session
 * awaits, and a vault that locks in that window must not be left with a live
 * session over it. A session whose vault locked while it was being built
 * comes back already ended and is never the current one.
 */
export async function startHosting(input: HostInput): Promise<LiveHost> {
  armRestoreGuard();
  endHosting();
  let started: LiveHost | null = null;
  let carriers: Rendezvous | null = null;
  let locked = false;
  const stopWatch = liveSeams.onLock(() => {
    locked = true;
    if (started && host === started) {
      reportLiveOutcome("Live session", LIVE_VAULT_LOCKED_TRAY);
      endHosting();
    }
  });
  let post: ((code: string) => Promise<void>) | null = null;
  const source: RelaySource = { carriers: null };
  try {
    const built = await buildLiveHost(
      input,
      liveSeams.items,
      (code) => void post?.(code),
      source,
    );
    const made = built.next;
    started = made;
    // A session another start installed while this one was building ends.
    endHosting();
    if (locked) {
      reportLiveOutcome("Live session", LIVE_VAULT_LOCKED_TRAY);
      made.end("owner");
      stopWatch();
      return made;
    }
    host = made;
    stopLockWatch = stopWatch;
    made.subscribe((state) => {
      liveSeams.onHostState?.(state);
    });
    watchPlan();
    // The plan may already have withdrawn Live sessions while this was built.
    if (host !== made) return made;
    // The owner's own carriers: a minted credential here is the owner's, not
    // the one the link hands every joiner.
    carriers = openCarriers(
      built.own,
      made.link.secret,
      input.carriers,
      (code) => void made.receive(code),
      "owner",
    );
    source.carriers = carriers;
    hostCarriers = carriers;
    if (carriers) {
      const opened = carriers;
      post = poster(opened);
      made.subscribe((state) => {
        if (state.status === "ended") opened.close();
      });
    }
    changed();
    return made;
  } catch (error) {
    abandon(started, carriers, stopWatch);
    throw error;
  }
}

/**
 * A start that failed leaves nothing behind: the host it made (if it got
 * that far) ends, its carriers close, its lock watch goes, and it is not the
 * current session.
 */
function abandon(
  started: LiveHost | null,
  carriers: Rendezvous | null,
  stopWatch: () => void,
): void {
  stopWatch();
  carriers?.close();
  started?.end("owner");
  if (stopLockWatch === stopWatch) stopLockWatch = null;
  if (carriers && hostCarriers === carriers) hostCarriers = null;
  if (!started || host !== started) return;
  host = null;
  try {
    changed();
  } catch {
    // The failure that brought us here is the one to report.
  }
  unwatchPlanIfIdle();
}

export function currentHost(): LiveHost | null {
  return host;
}

/** The carriers the hosted session listens on, if its profile names any. */
export function currentHostCarriers(): Rendezvous | null {
  return hostCarriers;
}

/** End the hosted session for everyone. */
export function endHosting(): void {
  stopLockWatch?.();
  stopLockWatch = null;
  hostCarriers?.close();
  hostCarriers = null;
  if (!host) return;
  const endedId = host.id;
  noteLiveSessionEnded(endedId);
  // A joiner's standing shares are session-scoped. Drop the ones still stored
  // when the owner ends the session; a vault that is already locked keeps
  // their short cap instead.
  void name(vaultStore.activeTomb(), (named) =>
    revokeSharesForSession(named, endedId, systemShareWrite(named)),
  ).catch(() => undefined);
  host.end("owner");
  host = null;
  liveSeams.onHostingEnded?.();
  unwatchPlanIfIdle();
  changed();
}

/**
 * Start asking to join: the request code comes back for the person to send
 * the owner, and goes out on the link's carriers where they agreed to them.
 * Any session this tab had joined is left first, and a start that fails
 * leaves its own session, never one that has replaced it.
 */
export async function joinLive(input: JoinInput): Promise<LiveGuest> {
  armRestoreGuard();
  leaveLive();
  const prepared = await prepareJoinTrust({
    peerTrustSignal: input.peerTrustSignal,
    rememberedPeerFingerprint: input.rememberedPeerFingerprint,
    minimumPeerTrustEpoch: input.minimumPeerTrustEpoch,
    unverifiedManual: input.unverifiedManual === true,
  });
  if (!prepared.ok) throw new Error(`peer_trust_refused:${prepared.reason}`);
  if (input.stillWanted?.() === false) throw new Error("join_withdrawn");
  // The join screen refuses a link whose routes do not read; direct here.
  const routes = linkRoutes(input.link) ?? NO_ROUTES;
  const routing: PeerRouting = input.useRoutes
    ? { servers: routes.ice, relay: routes.relay, addresses: [] }
    : DIRECT_ROUTING;
  let next: LiveGuest | null = null;
  const carriers = input.useRoutes
    ? openCarriers(
        routes.carriers,
        input.link.secret,
        input.carriers,
        (code) => void next?.accept(code),
      )
    : null;
  guestCarriers = carriers;
  next = new LiveGuest({
    link: input.link,
    code: input.code,
    name: input.name,
    note: input.note,
    transport: input.transport(routing),
    routing,
    carriers: carriers ? guestCarriersFor(carriers) : null,
    peerTrust: prepared.material,
  });
  guest = next;
  watchPlan();
  // The plan may already have withdrawn Live sessions: left before it began.
  if (guest !== next) return next;
  changed();
  try {
    await next.start();
  } catch (error) {
    leaveGuest(next);
    throw error;
  }
  return next;
}

export function currentGuest(): LiveGuest | null {
  return guest;
}

/** The carriers the joined session's request goes out on, if any. */
export function currentGuestCarriers(): Rendezvous | null {
  return guestCarriers;
}

/** Leave this session, if it is still the one this tab has joined. */
export function leaveGuest(which: LiveGuest): void {
  if (guest === which) leaveLive();
}

/** Leave the joined session, dropping everything it held. */
export function leaveLive(): void {
  guestCarriers?.close();
  guestCarriers = null;
  if (!guest) return;
  guest.leave();
  guest = null;
  unwatchPlanIfIdle();
  changed();
}
