/** @vitest-environment jsdom */
import { describe, expect, it } from "vitest";
import {
  expectLifecycle,
  runtimeOf,
  testRuntimeImport,
} from "../runtime-test-kit.js";
import { createTestContext } from "../test-context.js";

describe("activity.log runtime", () => {
  const getRuntime = testRuntimeImport(
    "activity.log",
    () => import("./runtime.js"),
  );

  it("registers the activity section, routes, jump and target (LOAD-09)", async () => {
    await expectLifecycle(runtimeOf(getRuntime()), {
      capability: "activity.log",
      kinds: [
        "command-path",
        "keymap-jump",
        "route",
        "section",
        "tutorial-goal",
        "tutorial-route",
        "tutorial-target",
      ],
      count: 1 + 1 + 3 + 1 + 1 + 1 + 1,
    });
  });

  it("names the entries exactly, including the /wallet/activity alias", async () => {
    const t = createTestContext();
    const handle = await getRuntime().capabilityRuntime.activate(t.ctx);
    expect(
      t.entries("section").map((s) => [s.id, s.to, s.jump, s.icon, s.order]),
    ).toEqual([["activity", "/activity", "y", "clock", 60]]);
    expect(t.entries("route").map((r) => [r.id, r.path, r.framed])).toEqual([
      ["activity", "/activity", true],
      ["activity-event", "/activity/:eventId", true],
      ["wallet-activity-alias", "/wallet/activity", false],
    ]);
    expect(t.entries("command-path")).toEqual([
      { path: "/activity", label: "Activity" },
    ]);
    expect(t.entries("keymap-jump")).toEqual([{ key: "y", path: "/activity" }]);
    expect(t.entries("tutorial-target").map((d) => d.id)).toEqual([
      "nav.activity",
    ]);
    expect(t.entries("tutorial-goal").map((d) => d.id)).toEqual([
      "shell.sections.activity",
    ]);
    expect(t.entries("tutorial-route").map((d) => d.id)).toEqual(["/activity"]);
    await handle.dispose();
  });
});
