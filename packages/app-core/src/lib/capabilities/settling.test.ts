import type { CapabilityId } from "@opensesame/capability-composition";
import { overlapCast } from "@opensesame/os-domain";
import { describe, expect, it } from "vitest";
import { planIsSettling } from "./settling.js";

const IAM = "identity.local-iam";

/** The parts of a composition snapshot the answer is read from. */
function snapshot(
  approvedCapabilities: CapabilityId[],
  lifecycle: Parameters<typeof planIsSettling>[0]["lifecycle"],
  approvedModules = approvedCapabilities.map((id) => `${id}/runtime`),
): Parameters<typeof planIsSettling>[0] {
  return {
    generation: 2,
    plan: overlapCast({
      approvedCapabilities,
      approvedModules,
      capabilities: {},
    }),
    lifecycle,
  };
}

const PENDING = ["approved-not-loaded", "cached-offline", "loading"] as const;
const SETTLED = [
  "active",
  "disabled",
  "disabled-restart-required",
  "revocation-pending",
  "reload-required",
] as const;

/** The pass of the generation before is the last one that finished. */
const RUNNING = 1;
const FINISHED = 2;

describe("planIsSettling", () => {
  it("holds the door while an approved capability is still on its way", () => {
    // The browser-local consent popup opens straight at
    // /identity/authorize, whose route `identity.local-iam` registers when
    // its module activates. Deciding before that redirected the popup to
    // the vault and ended the sign-in it was opened to complete.
    // Saved for offline use is not loaded either: it is still on its way.
    for (const state of PENDING) {
      expect(planIsSettling(snapshot([IAM], { [IAM]: state }), RUNNING)).toBe(
        true,
      );
    }
  });

  it("lets a settled plan decide, including one that failed to load", () => {
    for (const state of SETTLED) {
      expect(planIsSettling(snapshot([IAM], { [IAM]: state }), RUNNING)).toBe(
        false,
      );
    }
  });

  it("opens the door once the activation pass is over, whatever failed in it", () => {
    // A module that did not load goes back to `approved-not-loaded`.
    for (const state of PENDING) {
      expect(planIsSettling(snapshot([IAM], { [IAM]: state }), FINISHED)).toBe(
        false,
      );
    }
  });

  it("does not wait for a capability with nothing to activate", () => {
    // `settings.core` is linked into the page and `notifications.web-push`
    // here runs in the worker alone: neither ever becomes `active`.
    expect(
      planIsSettling(
        snapshot(
          ["settings.core", "notifications.web-push"],
          {
            "settings.core": "approved-not-loaded",
            "notifications.web-push": "approved-not-loaded",
          },
          ["notifications.web-push/worker"],
        ),
        RUNNING,
      ),
    ).toBe(false);
  });

  it("ignores a lifecycle for a capability this plan did not approve", () => {
    expect(
      planIsSettling(
        snapshot([IAM], { [IAM]: "active", "wallet.spending": "loading" }),
        RUNNING,
      ),
    ).toBe(false);
  });

  it("is false with no plan and with nothing approved", () => {
    expect(
      planIsSettling({ generation: 0, plan: null, lifecycle: {} }, -1),
    ).toBe(false);
    expect(
      planIsSettling(snapshot([], { "wallet.spending": "loading" }), RUNNING),
    ).toBe(false);
  });
});
