/**
 * A looked-up invite, kept for the rest of this tab (ADR 0136).
 *
 * Presenting spends the offer's one presentation, and a second present burns
 * it for everyone. So once an offer is on screen, a reload must not ask
 * again: the endpoint, the bearer and the manifest wait here, tab-scoped and
 * bounded by the offer's own expiry.
 *
 * What never waits here is the out-of-band code. The removed ceremony wrote
 * the bearer and the code into the same storage entry, which put both halves
 * of the invite within one read of anything running on the page; the code
 * is typed at the moment it is used and lives in no store at all.
 */

import {
  type BoundaryValue,
  isJsonObject,
  isNumber,
  isString,
} from "@opensesame/os-domain";
import { maybeSessionStore } from "../../ports.js";
import { normalizeApiBase } from "../urls.js";
import {
  type CapturedInvite,
  forgetWaitingInvite,
  isInviteToken,
} from "./invite.js";
import { wasPresented } from "./presented.js";
import { type JoinOffer, readOffer } from "./wire.js";

const KEY = "join.pending.v2";
/** The removed ceremony's entry: bearer and code together. Never read, only erased. */
const LEGACY_KEY = "join.invite.v1";
/**
 * Kept as long as the offer lives — a shorter life would bring the double
 * present back for anybody slow to get the code — or, when the offer states
 * no expiry, for the Host's own ceiling on an offer (24 hours).
 */
const MAX_AGE_MS = 24 * 60 * 60 * 1000;

export type PendingJoin = Readonly<{
  endpoint: string;
  token: string;
  offer: JoinOffer;
}>;

type Stored = PendingJoin & { expiresAt: number };

function expiresAt(offer: JoinOffer, now: number): number {
  const cap = now + MAX_AGE_MS;
  return offer.expiresAt === null ? cap : Math.min(offer.expiresAt, cap);
}

/** The offer, back in the Host's own spelling so one reader serves both. */
function wireOffer(offer: JoinOffer) {
  return {
    id: offer.id,
    manifest_digest: offer.manifestDigest,
    expires_at:
      offer.expiresAt === null ? null : new Date(offer.expiresAt).toISOString(),
    // What was shown is what is kept; the count of the rest rides along.
    items: offer.items.map((item) => ({
      id: item.id,
      display_name: item.displayName,
      provider_id: item.providerId,
      actions: [...item.actions.shown],
      resources: [...item.resources.shown],
      more_actions: item.actions.more,
      more_resources: item.resources.more,
      expires_in_seconds: item.lifetime,
      required: item.required,
      dependencies: [...item.dependencies],
    })),
  };
}

export function writePendingJoin(pending: PendingJoin, now = Date.now()): void {
  const stored = {
    v: 2,
    endpoint: pending.endpoint,
    token: pending.token,
    offer: wireOffer(pending.offer),
    expiresAt: expiresAt(pending.offer, now),
  };
  try {
    maybeSessionStore()?.setItem(KEY, JSON.stringify(stored));
  } catch {
    // The ceremony still finishes in one sitting.
  }
}

function parse(raw: string, now: number): Stored | null {
  const value: BoundaryValue = JSON.parse(raw);
  if (!isJsonObject(value) || value.v !== 2) return null;
  const { endpoint, token, offer } = value;
  if (!isString(endpoint) || normalizeApiBase(endpoint) !== endpoint)
    return null;
  if (!isString(token) || !isInviteToken(token)) return null;
  if (!isNumber(value.expiresAt) || value.expiresAt <= now) return null;
  return {
    endpoint,
    token,
    offer: readOffer({ offer }),
    expiresAt: value.expiresAt,
  };
}

/** The pending join, or null — an expired or malformed entry is removed. */
export function readPendingJoin(now = Date.now()): PendingJoin | null {
  const store = maybeSessionStore();
  let raw: string | null = null;
  try {
    store?.removeItem(LEGACY_KEY);
    raw = store?.getItem(KEY) ?? null;
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    const stored = parse(raw, now);
    if (stored) return stored;
  } catch {
    // Fall through: whatever this was, it is not a pending join.
  }
  clearHeldOffer();
  return null;
}

/**
 * Whether an invite can still open its ceremony. One this device already sent
 * opens only while its offer is held; a leaked one never opened anything.
 */
export async function inviteStillOpens(
  invite: CapturedInvite,
): Promise<boolean> {
  if (invite.kind !== "invite") return invite.kind === "live";
  const { token } = invite.invite;
  return !(await wasPresented(token)) || readPendingJoin()?.token === token;
}

/** Signing out: neither a looked-up offer nor a waiting invite stays. */
export function clearPendingJoin(): void {
  forgetWaitingInvite();
  clearHeldOffer();
}

/** Let go of the looked-up offer: it was claimed, or the Host says it is gone. */
export function clearHeldOffer(): void {
  try {
    maybeSessionStore()?.removeItem(KEY);
    maybeSessionStore()?.removeItem(LEGACY_KEY);
  } catch {
    // Nothing stored.
  }
}
