/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  expectLifecycle,
  runtimeOf,
  testRuntimeImport,
} from "../runtime-test-kit.js";
import { createTestContext } from "../test-context.js";

const KINDS = [
  "command-path",
  "keymap-jump",
  "route",
  "section",
  "tutorial-goal",
  "tutorial-route",
  "tutorial-target",
  "unlock-effect",
];

describe("access.authority runtime", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const getRuntime = testRuntimeImport(
    "access.authority",
    () => import("./runtime.js"),
  );

  it("registers the Access contributions and disposes them (LOAD-09)", async () => {
    const { targets, goals, routes } = getRuntime().TUTORIAL;
    await expectLifecycle(runtimeOf(getRuntime()), {
      capability: "access.authority",
      kinds: KINDS,
      // 1 section + 3 routes + 1 section command + 6 tab commands + 1 jump
      // + 1 unlock effect + tutorial descriptors
      count:
        1 + 3 + 1 + 6 + 1 + 1 + targets.length + goals.length + routes.length,
    });
  });

  it("names the section (g a, authority, order 30), routes and aliases exactly", async () => {
    const t = createTestContext();
    const handle = await getRuntime().capabilityRuntime.activate(t.ctx);
    expect(
      t.entries("section").map((s) => [s.id, s.to, s.jump, s.icon, s.order]),
    ).toEqual([["access", "/access", "a", "authority", 30]]);
    expect(t.entries("section")[0]?.Tree).toBeTypeOf("function");
    expect(
      t.entries("route").map((r) => [r.id, r.path, r.framed, r.gate]),
    ).toEqual([
      ["access", "/access/:tab?/:rest?", true, undefined],
      ["agents-alias", "/agents", false, undefined],
      ["sites-alias", "/sites", false, undefined],
    ]);
    // The section, then one destination per tab: a tab is somewhere the
    // command bar and the browser tool may go exactly while this capability
    // draws it.
    expect(t.entries("command-path")).toEqual([
      { path: "/access", label: "Access" },
      { path: "/access?view=grants", label: "Access · Grants" },
      { path: "/access?view=requests", label: "Access · Requests" },
      { path: "/access?view=sessions", label: "Access · Sessions" },
      { path: "/access?view=connectors", label: "Access · Connectors" },
      { path: "/access?view=resources", label: "Access · Resources" },
      { path: "/access?view=policies", label: "Access · Policies" },
    ]);
    expect(t.entries("keymap-jump")).toEqual([{ key: "a", path: "/access" }]);
    expect(t.entries("tutorial-target").map((d) => d.id)).toEqual(
      getRuntime().TUTORIAL.targets.map((d) => d.id),
    );
    expect(t.entries("tutorial-target").map((d) => d.id)).toContain(
      "nav.access",
    );
    expect(t.entries("tutorial-goal").map((d) => d.id)).toEqual(
      getRuntime().TUTORIAL.goals.map((d) => d.id),
    );
    expect(t.entries("tutorial-goal").map((d) => d.id)).toContain(
      "identity.local.requests.manage",
    );
    expect(t.entries("tutorial-route").map((d) => d.id)).toEqual([
      "/access",
      "/access/shares",
      "/access/requests",
      "/access/resources",
      "/access/policies",
    ]);
    expect(t.hydrated).toEqual([]);
    await handle.dispose();
  });

  it("writes any receipt still waiting when the vault is opened, and fails nothing when none is", async () => {
    const t = createTestContext();
    const handle = await getRuntime().capabilityRuntime.activate(t.ctx);
    const [effect] = t.entries("unlock-effect");
    expect(effect?.id).toBe("receipts-flush");
    await expect(
      effect?.run({
        tomb: "no-such-tomb",
        guest: false,
        signal: new AbortController().signal,
      }),
    ).resolves.toBeUndefined();
    await handle.dispose();
  });
});
