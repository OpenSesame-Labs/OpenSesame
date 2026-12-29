/** @vitest-environment jsdom */
import { identityServes } from "@opensesame/app-core/lib/identity-plane.js";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  approved,
  profilePlan,
  profileSelection,
} from "../../lib/capabilities/__tests__/vault-profiles.js";
import {
  type ImportSideEffects,
  NO_SIDE_EFFECTS,
  expectLifecycle,
  importUnderSpies,
  runtimeOf,
} from "../runtime-test-kit.js";
import { createTestContext } from "../test-context.js";
import type * as Runtime from "./runtime.js";

let runtime: typeof Runtime;
const CAPABILITY = "notifications.local";

describe("notifications.local runtime", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  let effects: ImportSideEffects;
  const request = vi.fn();
  beforeAll(async () => {
    vi.stubGlobal("Notification", {
      permission: "default",
      requestPermission: request,
    });
    try {
      ({ module: runtime, effects } = await importUnderSpies(
        () => import("./runtime.js"),
      ));
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("imports with no fetch, timer, DOM, storage or permission side effect", () => {
    expect(effects).toEqual(NO_SIDE_EFFECTS);
    expect(request).not.toHaveBeenCalled();
    expect(runtime.capabilityRuntime.capability).toBe(CAPABILITY);
  });

  it("registers its panel, its watcher and its walkthrough, and disposes them (LOAD-09)", async () => {
    const { targets, goals } = runtime.TUTORIAL;
    await expectLifecycle(runtimeOf(runtime), {
      capability: "notifications.local",
      kinds: [
        "settings-panel",
        "tutorial-goal",
        "tutorial-target",
        "unlock-effect",
      ],
      count: 1 + 1 + targets.length + goals.length,
    });
  });

  it("draws its panel inside its own Capabilities section, with its file", async () => {
    const t = createTestContext();
    const handle = await runtime.capabilityRuntime.activate(t.ctx);
    const [panel] = t.entries("settings-panel");
    expect(panel?.category).toBe("features.feature-local-notifications");
    expect(panel?.files?.list().map((file) => file.path)).toEqual([
      "settings/features/local-notifications.json",
    ]);
    await handle.dispose();
  });

  it("asks the plane for nothing and registers nothing in it: the device serves no notifications family", async () => {
    expect(identityServes("notifications")).toBe(false);
    const t = createTestContext();
    const handle = await runtime.capabilityRuntime.activate(t.ctx);
    expect(identityServes("notifications")).toBe(false);
    await handle.dispose();
    expect(identityServes("notifications")).toBe(false);
  });

  it("is absent from the minimal and family plans, and present only once a person chooses it", () => {
    for (const profile of ["minimal-local", "family-local"]) {
      expect(
        approved(profilePlan(profile), CAPABILITY),
        `${profile} resolves ${CAPABILITY}`,
      ).toBe(false);
    }
    // Chosen, with the dependency it needs, under a plan that offers both.
    const chosen = profilePlan("minimal-local", {
      installation: {
        ...profileSelection("minimal-local"),
        selectedOptional: ["identity.local-iam", CAPABILITY],
      },
    });
    expect(approved(chosen, CAPABILITY)).toBe(true);
    // Never without the capability it depends on: nothing would raise a
    // request to be told about.
    const alone = profilePlan("minimal-local", {
      installation: {
        ...profileSelection("minimal-local"),
        selectedOptional: [CAPABILITY],
      },
    });
    expect(approved(alone, "identity.local-iam")).toBe(true);
  });

  it("reaches no network and asks for no permission on activation", async () => {
    const request = vi.fn();
    vi.stubGlobal("Notification", {
      permission: "default",
      requestPermission: request,
    });
    const t = createTestContext();
    const handle = await runtime.capabilityRuntime.activate(t.ctx);
    expect(t.egressCalls).toEqual([]);
    expect(request).not.toHaveBeenCalled();
    await handle.dispose();
    vi.unstubAllGlobals();
  });

  it("starts a watcher per unlock that stops, and takes its marks down, with its signal", async () => {
    const t = createTestContext();
    const handle = await runtime.capabilityRuntime.activate(t.ctx);
    const [effect] = t.entries("unlock-effect");
    const controller = new AbortController();
    const running = effect?.run({
      tomb: "no-such-tomb",
      guest: false,
      signal: controller.signal,
    });
    // The inbox of a tomb that is not open cannot be read, so nothing is
    // marked; stopping it resolves and leaves the page as it found it.
    controller.abort();
    await expect(running).resolves.toBeUndefined();
    await handle.dispose();
  });
});
