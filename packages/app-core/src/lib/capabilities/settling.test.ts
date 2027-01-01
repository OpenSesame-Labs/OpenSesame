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
  // The consent popup needs its route registered before it decides whether
  // to redirect. An offline module can still load until the pass finishes.
  function check(
    states: typeof PENDING | typeof SETTLED,
    pass: number,
    expected: boolean,
  ) {
    for (const state of states) {
      const current = snapshot([IAM], { [IAM]: state });
      expect(planIsSettling(current, pass)).toBe(expected);
    }
  }
  it("holds the door while an approved capability is still on its way", () =>
    check(PENDING, RUNNING, true));
  it("lets a settled plan decide, including one that failed to load", () =>
    check(SETTLED, RUNNING, false));
  // A failed activation returns to approved-not-loaded.
  it("opens the door once the activation pass is over, whatever failed in it", () =>
    check(PENDING, FINISHED, false));

  it("does not wait for a capability with nothing to activate", () => {
    // `settings.core` is linked into the page and `notifications.web-push`
    // here runs in the worker alone: neither ever becomes `active`.
    const current = snapshot(
      ["settings.core", "notifications.web-push"],
      {
        "settings.core": "approved-not-loaded",
        "notifications.web-push": "approved-not-loaded",
      },
      ["notifications.web-push/worker"],
    );
    expect(planIsSettling(current, RUNNING)).toBe(false);
  });

  it("ignores a lifecycle for a capability this plan did not approve", () => {
    const current = snapshot([IAM], {
      [IAM]: "active",
      "wallet.spending": "loading",
    });
    expect(planIsSettling(current, RUNNING)).toBe(false);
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
