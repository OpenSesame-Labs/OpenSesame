/**
 * Why a tailnet admin call did not happen, as a code a panel branches on and
 * the words it shows. The daemon's own codes (`tags_required`,
 * `tailscale_rejected`, …) pass through unchanged; the page adds its own for
 * what happens before a request leaves (`not-a-code`, `locked`, …).
 */

/** Codes the page raises itself; the daemon's arrive as they were sent. */
export type TailnetLocalCode =
  | "not-a-code"
  | "other-origin"
  | "locked"
  | "shared-origin"
  | "unreachable"
  | "pairing-refused"
  | "malformed"
  | "target-changed"
  | "no-daemon";

export class TailnetAdminError extends Error {
  constructor(
    readonly code: string,
    readonly status = 0,
    /** Tailscale's own explanation of a refused request, when it gave one. */
    readonly detail = "",
  ) {
    super(code);
    this.name = "TailnetAdminError";
  }
}

const SAID = {
  "not-a-code": "Paste a valid pairing code from your device manager.",
  "other-origin":
    "This code is for another site. Get a new code for this page.",
  locked: "Unlock your own vault to connect the device manager.",
  "shared-origin":
    "Device management is unavailable on this demo site. Use your own installation.",
  unreachable:
    "Check that the device manager is running and available through Tailscale Serve.",
  "pairing-refused":
    "Get a new pairing code. Each code works once and expires after five minutes.",
  malformed: "Couldn’t read the device manager’s response. Try again.",
  "target-changed": "The connection changed. Try again.",
  "no-daemon": "Connect a device manager first.",
  tailnet_pairing_required: "Pair this page with the device manager again.",
  role_forbidden: "You can view this network but can’t change it.",
  tailnet_not_connected: "Connect the device manager to Tailscale first.",
  tailnet_admin_unavailable: "The device manager can’t save network settings.",
  tailscale_credential_refused:
    "Tailscale denied access. Check whether the device manager’s key expired or needs more permissions.",
  tailscale_unavailable: "Tailscale did not answer. Try again shortly.",
  tailscale_rejected: "Tailscale refused the change.",
  tags_required: "Add at least one tag to this key.",
  not_found: "That device or key is no longer on the tailnet.",
  rate_limited: "Too many changes at once. Wait a moment and try again.",
  invalid_name: "A name is one label of lowercase letters, digits and hyphens.",
  invalid_tags:
    "Each tag is tag: and a lowercase name that starts with a letter.",
  invalid_routes:
    "Enter a network range starting at its first address, like 10.0.0.0/16.",
  invalid_description:
    "A description is at most 50 letters, digits, spaces and hyphens.",
  invalid_expiry: "A key lasts between one hour and 90 days.",
} as const;

function said(code: string): string | undefined {
  for (const [key, text] of Object.entries(SAID)) if (key === code) return text;
  return undefined;
}

/** What a panel shows for an error: its words, and Tailscale's when it gave some. */
export function tailnetErrorText(error: TailnetAdminError): string {
  const text = said(error.code);
  if (!text)
    return "The device manager couldn’t complete the request. Try again.";
  return error.code === "tailscale_rejected" && error.detail
    ? `${text} ${error.detail}`
    : text;
}
