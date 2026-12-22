/** The copy of an open live link that a reload reads back; the tab ends it. */

import { sessionStore } from "../../ports.js";
import { type LiveLink, liveValue, readLiveValue } from "../live/link.js";

const KEY = "opensesame.live.link.v1";

/** Keep the bearer across a capability-setup reload. False: nowhere to. */
export function rememberLiveLink(link: LiveLink): boolean {
  try {
    sessionStore().setItem(KEY, liveValue(link));
    return true;
  } catch {
    // Private mode: the in-memory copy is what remains.
    return false;
  }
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
