/**
 * One status per capability, as a glyph tone and a short label (P-TRUTH).
 *
 * Each claim is its own: deselected, blocked by your administrator, unavailable in
 * this distribution, unsupported by this browser, consent required, active,
 * restart required, reload to start, saved offline. None implies another,
 * and a preview never reads as applied. The ladder is read in three passes — what this installation can
 * even run, what the draft is previewing, and what is running now — so no
 * single test collapses two different truths.
 */

import type {
  CapabilityLifecycle,
  CapabilityState,
} from "@opensesame/capability-composition";
import type { StatusTone } from "../../components/StatusMark.js";

export type CapabilityStatus = Readonly<{ tone: StatusTone; label: string }>;

/** Approved, waiting for a fresh document before it can start. */
const RELOAD: CapabilityStatus = { tone: "warn", label: "reload to start" };

/** Nothing this installation cannot run gets past here. */
function availability(state: CapabilityState): CapabilityStatus | null {
  if (state.tier === "core") {
    // Always on is the default; an operator may still withdraw it (ADR 0142).
    if (!state.approved)
      return { tone: "err", label: "turned off by your administrator" };
    return state.reasons.includes("RELOAD_REQUIRED")
      ? RELOAD
      : { tone: "ok", label: "always on" };
  }
  if (!state.distributed) {
    return { tone: "idle", label: "unavailable in this version" };
  }
  if (state.reasons.includes("PROHIBITED_BY_INSTANCE")) {
    return { tone: "err", label: "blocked by your administrator" };
  }
  if (state.reasons.includes("NOT_PERMITTED_BY_INSTANCE")) {
    return { tone: "idle", label: "not approved by your administrator" };
  }
  if (!state.runtimeSupported) {
    return { tone: "warn", label: "unsupported by this browser" };
  }
  return null;
}

/** A draft is a preview: it may never read as though it had been applied. */
function preview(
  state: CapabilityState,
  previewSelected: boolean | null,
): CapabilityStatus | null {
  if (previewSelected === true && !state.approved) {
    return { tone: "warn", label: "selected · not yet applied" };
  }
  if (previewSelected === false && state.approved) {
    return { tone: "warn", label: "deselected · not yet applied" };
  }
  return null;
}

function standing(
  state: CapabilityState,
  lifecycle: CapabilityLifecycle | undefined,
): CapabilityStatus {
  if (state.reasons.includes("DEPENDENCY_CONFLICT")) {
    return { tone: "err", label: "conflict" };
  }
  if (state.reasons.includes("REQUIRED_NOT_ACCEPTED")) {
    return { tone: "warn", label: "acceptance required" };
  }
  if (lifecycle === "active") return { tone: "ok", label: "active" };
  if (lifecycle === "loading") return { tone: "ok", label: "starting" };
  if (
    lifecycle === "reload-required" ||
    state.reasons.includes("RELOAD_REQUIRED")
  )
    return RELOAD;
  if (state.approved && lifecycle === "cached-offline")
    return { tone: "ok", label: "saved offline" };
  if (state.approved) return { tone: "ok", label: "approved" };
  if (
    state.reasons.includes("CONSENT_REQUIRED") ||
    lifecycle === "consent-required"
  ) {
    return { tone: "warn", label: "consent required" };
  }
  if (lifecycle === "disabled") return { tone: "idle", label: "disabled" };
  return { tone: "idle", label: "deselected" };
}

export function capabilityStatus(
  state: CapabilityState | null | undefined,
  lifecycle: CapabilityLifecycle | undefined,
  previewSelected: boolean | null = null,
): CapabilityStatus {
  if (!state) return { tone: "idle", label: "unknown to this catalog" };
  const unavailable = availability(state);
  if (unavailable) return unavailable;
  if (state.restartRequired || lifecycle === "disabled-restart-required") {
    return { tone: "warn", label: "restart required" };
  }
  return preview(state, previewSelected) ?? standing(state, lifecycle);
}
