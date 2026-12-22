/** The copy of an open live link that a reload reads back; the tab ends it. */

import { sessionStore } from "../../ports.js";
import { onAtRestReady } from "../at-rest/key.js";
import { type LiveLink, liveValue, readLiveValue } from "../live/link.js";

const KEY = "opensesame.live.link.v1";

/** Whether the copy is on disk: the store's own keys, not what it holds back. */
function landed(): boolean {
  try {
    const store = sessionStore();
    for (let index = 0; index < store.length; index += 1)
      if (store.key(index) === KEY) return true;
  } catch {
    /* no storage */
  }
  return false;
}

/**
 * Keep the bearer across a capability-setup reload. `kept` hears of it once
 * a reload can count on the copy: a write is held in memory until the at-rest
 * key loads, and for good where that key cannot be stored or the disk is full.
 */
export function rememberLiveLink(link: LiveLink, kept?: () => void): void {
  try {
    // First out, so that finding the key later means this write landed.
    sessionStore().removeItem(KEY);
    sessionStore().setItem(KEY, liveValue(link));
  } catch {
    // Private mode: the in-memory copy is what remains.
    return;
  }
  if (!kept) return;
  onAtRestReady(() => {
    if (landed()) kept();
  });
}

export function forgetLiveLink(): void {
  try {
    sessionStore().removeItem(KEY);
  } catch {
    /* ignore */
  }
}

/**
 * The live link a reload kept. Reading does not spend it: the capability's
 * consent can reload the page again before the person has even seen the form,
 * and a one-shot read loses the link on that second load.
 */
export function takePersistedLiveLink(): LiveLink | null {
  try {
    const raw = sessionStore().getItem(KEY);
    return raw ? readLiveValue(raw) : null;
  } catch {
    return null;
  }
}
