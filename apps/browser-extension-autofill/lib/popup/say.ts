/**
 * The popup's words for an outcome code. They reach the page only as a
 * status mark's `aria-label` and `title` (docs/design/controls.md §3), never
 * as a paragraph, and never carry a value.
 */
import type { Outcome } from "../fill/protocol";

export type Tone = "ok" | "warn" | "off";

const HIDDEN_FIELD = "The field is not visible, so nothing was filled";

const SAY = new Map<string, string>(
  Object.entries({
    filled: "Filled",
    ready: "Ready",
    site_off: "Autofill is off on this site",
    plugin_off: "The autofill plugin is off on this computer",
    permission_not_granted: "Allow site access in your browser",
    passkey_offered: "This page offers a passkey. Use it instead",
    choose_in_popup: "More than one entry matches. Choose one",
    no_match: "No entries match this field and site",
    no_page: "This tab has no web page to fill",
    not_paired: "Not paired with this computer yet",
    approval_required:
      "On this computer, review the request with opensesame daemon fill requests, then run opensesame daemon fill authorize with its ID. Reopen this popup and retry Fill",
    no_focused_field: "Focus a login, card or one-time code field first",
    not_a_login_field: "Choose a supported login, card or one-time code field",
    not_top_frame:
      "Only fields in the page itself are filled, never in a frame",
    origin_mismatch: "The page changed, so nothing was filled",
    focus_moved: "Focus moved, so nothing was filled",
    covered: HIDDEN_FIELD,
    transparent: HIDDEN_FIELD,
    hidden: HIDDEN_FIELD,
    off_screen: HIDDEN_FIELD,
    zero_size: HIDDEN_FIELD,
    pepper_next: "Filled. Type your part of the password now",
    legacy_password: "Open this login in your vault to update the password",
    store_locked: "Unlock your vault on this computer",
    background_unavailable: "Reopen the popup to reconnect to the extension",
    daemon_unreachable: "Start the OpenSesame app on this computer",
    rate_limited: "Too many fills. Wait a moment",
    guard_unavailable: "This page cannot be filled",
  }),
);

const OK = new Set(["filled", "ready", "pepper_next"]);

/** A person-readable line for an outcome code. */
export function describeOutcome(outcome: Outcome): string {
  return SAY.get(outcome) ?? "Couldn’t fill this field. Try again";
}

export function toneOf(outcome: Outcome): Tone {
  if (OK.has(outcome)) return "ok";
  return outcome === "site_off" || outcome === "plugin_off" ? "off" : "warn";
}
