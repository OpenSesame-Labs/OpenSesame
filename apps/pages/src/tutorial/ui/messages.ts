/**
 * Every sentence support says when something goes wrong.
 *
 * A person stuck in a vault gets a sentence, not a code and never a stack
 * trace: the failing identifier is the developer's half of the story, and the
 * half that leaks internals. Each map is keyed by a frozen union, so a new
 * failure code is a compile error here rather than a blank panel in front of
 * somebody who already could not work out what to do.
 */

import type { WebMcpRegistrationSnapshot } from "@opensesame/app-core/webmcp/registration.js";
import type { GuideRuntimeErrorCode } from "@opensesame/guide-runtime";
import type {
  SupportErrorCode,
  SupportUnavailableReason,
} from "@opensesame/support-agent";

/** Why nothing can answer — said plainly, including when the answer is "we can't". */
export const UNAVAILABLE_TEXT = {
  no_local_model:
    "AI help isn’t available here. Search the written help instead.",
  model_not_downloaded: "Download the model to get AI help on this device.",
  no_remote_endpoint:
    "AI help isn’t set up here. Search the written help instead.",
  offline: "This device is offline, so nothing can be asked right now.",
  vault_locked: "The vault is locked.",
  platform_unsupported:
    "AI help isn’t available in this browser. Search the written help instead.",
} satisfies Record<SupportUnavailableReason, string>;

export const SUPPORT_ERROR_TEXT = {
  AGENT_UNAVAILABLE: "Nothing is available to answer that right now.",
  AGENT_ABORTED: "Stopped.",
  AGENT_PROTOCOL_ERROR:
    "The answer was incomplete. Try again or search the written help.",
  AGENT_OUTPUT_INVALID: "We couldn’t use this answer. Nothing ran.",
  EGRESS_REFUSED: "That question was not allowed to leave this device.",
  VAULT_LOCKED: "The vault locked, so the conversation was dropped.",
} satisfies Record<SupportErrorCode, string>;

export const GUIDE_ERROR_TEXT = {
  TARGET_NOT_MOUNTED:
    "This step isn’t available on this screen. The walkthrough stopped.",
  UNKNOWN_TARGET: "This step is unavailable. Try another walkthrough.",
  UNKNOWN_ROUTE: "This screen is unavailable. Try another walkthrough.",
  UNKNOWN_PREDICATE:
    "We couldn’t check your progress. The walkthrough stopped.",
  GUIDE_VALIDATION_ERROR: "This walkthrough couldn’t start. Nothing ran.",
  GUIDE_TIMEOUT: "The walkthrough timed out. Try again when you’re ready.",
  GUIDE_SUPERSEDED: "A newer walkthrough took over.",
  VAULT_LOCKED: "The vault locked, so the walkthrough stopped.",
} satisfies Record<GuideRuntimeErrorCode, string>;

/**
 * A walkthrough the compiler refused. The codes it failed with are a
 * developer's fact; the person is told only that nothing ran.
 */
export const GUIDE_REFUSED_TEXT =
  "The walkthrough couldn’t start. Nothing ran.";

/**
 * Where an answer's procedure came from. The written help is the source of
 * truth for how this interface works (ADR 0088 §10), so every model answer is
 * labelled by whether it rested on it — and when a reply cited nothing while
 * the written help plainly covers the question, the written answer is put
 * beside it rather than left to a person to go and find.
 */
export function citedHelpText(titles: readonly string[]): string {
  const quoted = titles.map((title) => `“${title}”`).join(", ");
  return `Drawn from the written help: ${quoted}.`;
}

export function writtenHelpSaysText(title: string, answer: string): string {
  return `Check this reply against the written help. “${title}” — ${answer}`;
}

export const NOTHING_WRITTEN_TEXT =
  "The written help doesn’t cover this. Check the answer before following it.";

export const UNVERIFIED_TEXT =
  "The written help couldn’t confirm this answer. Some controls may be unavailable.";

/**
 * What this page has told the browser's model context, in one line a
 * person can check against the DevTools WebMCP panel. The number is
 * the tools the page holds registered right now, not a static
 * catalog: a locked vault reports its boot tools, an unlocked one
 * its session tools as well. A browser with no model context reads
 * as the count nothing reaches — how to turn the API on is the
 * browser's own settings, never a sentence this app narrates.
 */
export function webmcpStatusText(snapshot: WebMcpRegistrationSnapshot): string {
  const total = snapshot.implemented.length;
  const refused = snapshot.failures.length;
  const noun = (count: number) => (count === 1 ? "tool" : "tools");
  if (snapshot.source === null) {
    return `WebMCP: this browser exposes no model context, so its agent sees none of the ${total} ${noun(total)} this page has ready.`;
  }
  const exposed = snapshot.accepted.length;
  const where = `${snapshot.source}.modelContext`;
  const base = `WebMCP: ${exposed} ${noun(exposed)} exposed to this browser's agent through ${where}`;
  if (refused === 0) return `${base}.`;
  return `${base}; ${refused} refused by the browser (${snapshot.failures.map((failure) => failure.name).join(", ")}).`;
}

/** The one sentence for a failure with no code at all. */
export const UNEXPECTED_TEXT =
  "We couldn’t get an answer. Search the written help instead.";
