/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { currentTailnetDevices } from "../../sections/identity/tailnet-devices-slot.js";
import {
  expectLifecycle,
  runtimeOf,
  testRuntimeImport,
} from "../runtime-test-kit.js";
import { createTestContext } from "../test-context.js";

describe("networking.tailnet-devices runtime", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const getRuntime = testRuntimeImport(
    "networking.tailnet-devices",
    () => import("./runtime.js"),
  );

  it("registers only its walkthrough in the shell; its panels go in the Devices slot", async () => {
    await expectLifecycle(runtimeOf(getRuntime()), {
      capability: "networking.tailnet-devices",
      kinds: ["tutorial-goal", "tutorial-target"],
      count:
        getRuntime().TUTORIAL.targets.length +
        getRuntime().TUTORIAL.goals.length,
    });
  });

  it("fills the slot on activation, reaches no network, and empties it on dispose", async () => {
    const t = createTestContext();
    expect(currentTailnetDevices()).toBeNull();
    const handle = await getRuntime().capabilityRuntime.activate(t.ctx);
    expect(currentTailnetDevices()).not.toBeNull();
    expect(t.egressCalls).toEqual([]);
    await handle.dispose();
    expect(currentTailnetDevices()).toBeNull();
    await handle.dispose();
  });
});
