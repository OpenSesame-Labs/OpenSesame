/** @vitest-environment jsdom */
import { describe, expect, it } from "vitest";
import {
  expectLifecycle,
  runtimeOf,
  testRuntimeImport,
} from "../runtime-test-kit.js";
import { createTestContext } from "../test-context.js";

describe("sharing.trusted-contacts runtime", () => {
  const getRuntime = testRuntimeImport(
    "sharing.trusted-contacts",
    () => import("./runtime.js"),
  );

  it("registers the Trusted contacts Security panel and its walkthrough, and disposes them (LOAD-09)", async () => {
    await expectLifecycle(runtimeOf(getRuntime()), {
      capability: "sharing.trusted-contacts",
      kinds: [
        "settings-panel",
        "tutorial-goal",
        "tutorial-route",
        "tutorial-target",
      ],
      count:
        1 +
        getRuntime().TUTORIAL.targets.length +
        getRuntime().TUTORIAL.goals.length +
        getRuntime().TUTORIAL.routes.length,
    });
  });

  it("draws one panel inside Security, with no settings file and no network", async () => {
    const t = createTestContext();
    const handle = await getRuntime().capabilityRuntime.activate(t.ctx);
    const [panel] = t.entries("settings-panel");
    expect(panel?.id).toBe("trusted-contacts");
    expect(panel?.label).toBe("Trusted contacts");
    expect(panel?.category).toBe("security");
    expect(panel?.order).toBe(330);
    expect(panel?.files).toBeUndefined();
    expect(t.entries("settings-category")).toEqual([]);
    expect(t.egressCalls).toEqual([]);
    await handle.dispose();
  });
});
