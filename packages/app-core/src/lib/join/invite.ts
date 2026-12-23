/**
 * An invite to join, as a person holds it (ADR 0044, ADR 0136).
 *
 * An invite is two things that travel separately: a bearer link, and an
 * out-of-band code the owner reads aloud or sends some other way. The link
 * alone opens nothing. This module only reads and shapes them — it never
 * spends one — and it is strict on purpose: a paste that is not an invite is
 * refused here rather than posted somewhere to find out.
 *
 * The link may name the endpoint that minted it (`#token=…&endpoint=…`). That
 * name is untrusted input like everything else in a URL: the ceremony shows
 * it, flags it when it is not this deployment's own endpoint, and never
 * writes it into settings. Inferring the endpoint from the link's *origin*
 * — what the removed ceremony did — was wrong twice: a Pages or ceremonies
 * link is not served by the endpoint, and a pasted link silently re-pointed
 * the whole app's authority at whoever wrote it.
 */

import { maybePage } from "../../ports.js";
import {
  type LiveLink,
  holdLiveLink,
  liveValue,
  readLiveValue,
} from "../live/link.js";
import { normalizeApiBase } from "../urls.js";
import {
  announceInviteOutcome,
  announceWaitingInvite,
  dismissInviteOutcomes,
  dismissWaitingInvite,
} from "./invite-notices.js";
import {
  forgetLiveLink,
  rememberLiveLink,
  takePersistedLiveLink,
} from "./live-link-copy.js";

export { takePersistedLiveLink };

/** `osc_dlg_<offer id>.<random>` — the only bearer the join road spends. */
const INVITE_TOKEN = /^osc_dlg_[A-Za-z0-9_-]{1,64}\.[A-Za-z0-9_-]{32,128}$/;

/** The consent code alphabet the Host mints from (`generate_user_code`). */
const CODE_ALPHABET = /^[BCDFGHJKLMNPQRSTVWXZ]{8}$/;

const SESSION_ID =
  /^(?:session:)?([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;

/** A join request's note: the Host's own bound, in characters (ADR 0079 §7). */
export const NOTE_MAX = 280;

/** Characters as the Host counts them (`chars().count()`), not UTF-16 units. */
export function noteLength(note: string): number {
  return [...note.trim()].length;
}

export type Invite = Readonly<{
  token: string;
  /** The endpoint the link names, normalized — or null when it names none. */
  endpoint: string | null;
}>;

/** What arrived in the address bar, once it has been taken out of it. */
export type CapturedInvite =
  | Readonly<{ kind: "invite"; invite: Invite }>
  /** A live-session link: the owner's open tab is the endpoint (ADR 0150). */
  | Readonly<{ kind: "live"; link: LiveLink }>
  /** A bearer in the query string: logged, cached and sent as Referer. */
  | Readonly<{ kind: "leaked" }>
  /** Part of a link: a mail app wrapped it, or it was copied short. */
  | Readonly<{ kind: "cut"; of: "live" | "invite" }>;

export function isInviteToken(raw: string): boolean {
  return INVITE_TOKEN.test(raw);
}

function endpointFrom(raw: string | null): string | null {
  if (!raw) return null;
  return normalizeApiBase(raw);
}

function fromFragment(hash: string): Invite | null {
  const params = new URLSearchParams(hash.replace(/^#/, ""));
  const token = params.get("token")?.trim() ?? "";
  if (!isInviteToken(token)) return null;
  return { token, endpoint: endpointFrom(params.get("endpoint")) };
}

/**
 * Read a pasted invite: a link carrying `#token=`, or the bare token. Any
 * other text is not an invite. A token in a query string is refused — the
 * owner's tool never writes one, and one that arrives that way has already
 * been written to somebody's logs.
 */
export function parseInvite(raw: string): Invite | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048) return null;
  if (isInviteToken(trimmed)) return { token: trimmed, endpoint: null };
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  return fromFragment(url.hash);
}

/**
 * Normalize the out-of-band code to the Host's spelling, or null. The Host
 * counts every mismatch toward burning the offer, so a code that cannot be
 * right never leaves the page: case, spaces and the dash are forgiven,
 * anything outside the alphabet is not.
 */
export function normalizeInviteCode(raw: string): string | null {
  const letters = raw.toUpperCase().replace(/[\s-]/g, "");
  if (!CODE_ALPHABET.test(letters)) return null;
  return `${letters.slice(0, 4)}-${letters.slice(4)}`;
}

/** A public session's id, in the Host's canonical spelling, or null. */
export function normalizeSessionId(raw: string): string | null {
  const match = SESSION_ID.exec(raw.trim().toLowerCase());
  return match ? `session:${match[1]}` : null;
}

/** Invites waiting for the lock screen, the next one to open first. */
let waiting: CapturedInvite[] = [];
/** Bearers a Host will not take again, and whether that is because they joined. */
const usedUp = new Map<string, "accepted" | "gone">();
/** Invites on their way back whose last request has no answer yet. */
const settling = new Set<{ readonly invite: CapturedInvite }>();
const signOutListeners = new Set<() => void>();
let signOuts = 0;

function sameInvite(a: CapturedInvite, b: CapturedInvite): boolean {
  if (a.kind === "invite" && b.kind === "invite")
    return a.invite.token === b.invite.token;
  if (a.kind === "live" && b.kind === "live")
    return liveValue(a.link) === liveValue(b.link);
  return a.kind === b.kind;
}

function keepWaiting(next: CapturedInvite[]): void {
  waiting = next;
  if (waiting.length === 0) dismissWaitingInvite();
}

function others(invite: CapturedInvite): CapturedInvite[] {
  return waiting.filter((each) => !sameInvite(each, invite));
}

/** A Host invite or a live-session link in the fragment, whole or cut, or neither. */
function fromHash(hash: string): CapturedInvite | null {
  const params = new URLSearchParams(hash.replace(/^#/, ""));
  const live = params.get("live");
  const link = live ? readLiveValue(live) : null;
  if (link) return { kind: "live", link };
  const invite = fromFragment(hash);
  if (invite) return { kind: "invite", invite };
  if (live !== null) return { kind: "cut", of: "live" };
  return params.get("token")?.trim().startsWith("osc_dlg_")
    ? { kind: "cut", of: "invite" }
    : null;
}

/** `?…` or `#…` with the invite's own parameters taken out, nothing else. */
function without(raw: string, mark: "?" | "#"): string {
  const params = new URLSearchParams(raw.replace(/^[?#]/, ""));
  params.delete("token");
  params.delete("endpoint");
  params.delete("live");
  const rest = params.toString();
  return rest ? `${mark}${rest}` : "";
}

/**
 * Take an invite out of this page's address, once, before anything renders.
 *
 * The bearer leaves history immediately — a reload, a bookmark or a shared
 * screen must not carry it — and is held in memory until the unlock screen
 * asks for it. Only an invite's own parameters are removed: a drop link's
 * `osc_clm_` fragment belongs to the claim route and is left exactly as it
 * arrived, and anything else in the address stays where it was.
 */
export function captureInviteFromPage(): CapturedInvite | null {
  const page = maybePage();
  if (!page) return waiting[0] ?? null;
  const { pathname, search, hash } = page.location;
  const queried = new URLSearchParams(search).get("token") ?? "";
  if (queried.startsWith("osc_dlg_")) {
    const leaked: CapturedInvite = { kind: "leaked" };
    waiting = [leaked, ...others(leaked)];
    page.replaceUrl(`${pathname}${without(search, "?")}${hash}`);
    return leaked;
  }
  const arrived = hash ? fromHash(hash) : null;
  if (!arrived) return waiting[0] ?? null;
  waiting = [arrived, ...others(arrived)];
  if (arrived.kind === "live") {
    // A live link has to survive the optional capability's consent and the
    // reload that follows it. It stays in the address until a stored copy can
    // do that; where none can, the join screen takes it out.
    const { link } = arrived;
    rememberLiveLink(link, () => clearLiveAddress(link));
    return arrived;
  }
  page.replaceUrl(`${pathname}${search}${without(hash, "#")}`);
  return arrived;
}

const arrivals = new Set<(returned: boolean) => void>();
let watching = false;

/**
 * Offer the next waiting invite to the screen that can open it. If any is
 * left (the vault is unlocked, or another join is open), say so rather than
 * swallow it until the lock screen is free.
 */
function offerCapturedInvite(returned: boolean): void {
  for (const listener of arrivals) listener(returned);
  if (waiting.length > 0) announceWaitingInvite();
}

function endOf(invite: CapturedInvite): "accepted" | "gone" | undefined {
  return invite.kind === "invite" ? usedUp.get(invite.invite.token) : undefined;
}

/**
 * Take back an invite whose ceremony the opening vault displaced. It waits
 * behind any newer arrival. `settled` answers whether it can still open
 * (`inviteStillOpens`, `stash.ts`); if it cannot, the person is told how it
 * ended, unless the screen already said so. Closing it or signing out
 * meanwhile drops it without a word.
 */
export async function returnCapturedInvite(
  invite: CapturedInvite,
  settled: Promise<boolean>,
): Promise<void> {
  // A leaked or cut link is refused the moment its screen opens.
  if (invite.kind === "leaked" || invite.kind === "cut" || endOf(invite))
    return;
  const entry = { invite };
  settling.add(entry);
  const opens = await settled;
  if (!settling.delete(entry)) return;
  const end = endOf(invite);
  if (!opens || end) {
    announceInviteOutcome(end === "accepted");
    return;
  }
  waiting = [...others(invite), invite];
  offerCapturedInvite(true);
}

/**
 * Keep taking invites out of the address after boot. A link pasted into a
 * tab that already runs the app changes only the fragment — the page never
 * reloads, boot never runs again, and without this the bearer would sit in
 * the address bar for as long as the tab lives.
 */
export function watchInviteArrivals(): void {
  const page = maybePage();
  if (!page || watching) return;
  watching = true;
  page.addEventListener("hashchange", () => {
    const before = waiting[0] ?? null;
    if (captureInviteFromPage() === before) return;
    offerCapturedInvite(false);
  });
}

/**
 * Hear of an invite captured after boot, or `returned` by a ceremony the
 * vault displaced. Returns the unsubscribe.
 */
export function onInviteArrival(
  listener: (returned: boolean) => void,
): () => void {
  arrivals.add(listener);
  return () => {
    arrivals.delete(listener);
  };
}

/** This invite joined, or the Host said it is gone: never offer it again. */
export function retireInvite(
  token: string,
  end: "accepted" | "gone" = "gone",
): void {
  usedUp.set(token, end);
  keepWaiting(others({ kind: "invite", invite: { token, endpoint: null } }));
}

/** No copy of this one waits, or comes back to wait. */
function dropCopies(invite: CapturedInvite): void {
  for (const entry of settling)
    if (sameInvite(entry.invite, invite)) settling.delete(entry);
  keepWaiting(others(invite));
}

/** The live screen has this link: it is the one a reload has to bring back. */
export function liveLinkInHand(link: LiveLink): void {
  holdLiveLink(null);
  dropCopies({ kind: "live", link });
  rememberLiveLink(link);
}

/** Take a live link out of the address, where consent's reload needed it. */
function clearLiveAddress(only?: LiveLink): void {
  const page = maybePage();
  if (!page) return;
  const { pathname, search, hash } = page.location;
  const there = fromHash(hash);
  if (there?.kind !== "live") return;
  if (only && !sameInvite(there, { kind: "live", link: only })) return;
  page.replaceUrl(`${pathname}${search}${without(hash, "#")}`);
}

/**
 * The person closed this one. No copy of it waits, survives a reload or stays
 * in the address, so it does not open again by itself. Another link keeps its
 * own copies.
 */
export function closeInvite(invite: CapturedInvite): void {
  dropCopies(invite);
  if (invite.kind !== "live") return;
  holdLiveLink(null);
  const kept = takePersistedLiveLink();
  if (kept && sameInvite({ kind: "live", link: kept }, invite))
    forgetLiveLink();
  clearLiveAddress(invite.link);
}

/** How often this tab has signed out, so a late answer can tell it did. */
export function inviteSignOuts(): number {
  return signOuts;
}

/** Hear of a sign-out, to drop what a join screen holds of its own. */
export function onInviteSignOut(listener: () => void): () => void {
  signOutListeners.add(listener);
  return () => signOutListeners.delete(listener);
}

/** Signing out: a waiting invite is not the next person's to open. */
export function forgetWaitingInvite(): void {
  signOuts += 1;
  settling.clear();
  keepWaiting([]);
  holdLiveLink(null);
  forgetLiveLink();
  clearLiveAddress();
  dismissInviteOutcomes();
  for (const listener of signOutListeners) listener();
}

/** Hand the next waiting invite to the ceremony, and forget it here. */
export function takeCapturedInvite(): CapturedInvite | null {
  const [taken, ...rest] = waiting;
  if (!taken) return null;
  keepWaiting(rest);
  // The one opening now is the one a reload has to bring back.
  if (taken.kind === "live") rememberLiveLink(taken.link);
  return taken;
}

/** The live link that waits, left waiting until a screen has it in hand. */
export function waitingLiveLink(): LiveLink | null {
  const found = waiting.find((each) => each.kind === "live");
  return found?.link ?? null;
}

/**
 * The live link boot captured, taken only when that is what it was: the
 * live join screen (`/live`) reads it without spending a Host invite.
 */
export function takeCapturedLiveLink(): LiveLink | null {
  const link = waitingLiveLink();
  if (!link) return null;
  // Hold a session copy: capability consent can reload the page once more
  // before the person has joined. It is dropped on close, or replaced by the
  // next link.
  keepWaiting(others({ kind: "live", link }));
  rememberLiveLink(link);
  return link;
}

export function resetCapturedInviteForTests(): void {
  settling.clear();
  keepWaiting([]);
  usedUp.clear();
}
