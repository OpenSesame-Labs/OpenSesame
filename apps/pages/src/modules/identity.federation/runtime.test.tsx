/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  enabledIdentityViews,
  resetIdentityViewsForTests,
} from "../../sections/identity/identity-views.js";
import {
  expectLifecycle,
  runtimeOf,
  testRuntimeImport,
} from "../runtime-test-kit.js";
import { createTestContext } from "../test-context.js";

const KINDS = [
  "command-path",
  "setup-panel",
  "tutorial-goal",
  "tutorial-target",
  "webmcp-tool",
];

describe("identity.federation runtime", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    resetIdentityViewsForTests();
  });

  const getRuntime = testRuntimeImport(
    "identity.federation",
    () => import("./runtime.js"),
  );

  it("registers the federation contributions and disposes them (LOAD-09)", async () => {
    const { targets, goals } = getRuntime().TUTORIAL;
    await expectLifecycle(runtimeOf(getRuntime()), {
      capability: "identity.federation",
      kinds: KINDS,
      // 1 tab command + 2 setup panels + 1 webmcp tool + tutorial descriptors
      count: 1 + 2 + 1 + targets.length + goals.length,
    });
  });

  it("names the setup tabs, the tool and the authored entries exactly", async () => {
    const t = createTestContext();
    const handle = await getRuntime().capabilityRuntime.activate(t.ctx);
    expect(
      t.entries("setup-panel").map((p) => [p.id, p.tab, p.rail, p.order]),
    ).toEqual([
      ["identity", "identity", "Identity", 30],
      ["mfa", "mfa", "MFA", 40],
    ]);
    // The Providers tab is a destination only while this capability draws it.
    expect(t.entries("command-path")).toEqual([
      { path: "/identity?view=providers", label: "Identity · Providers" },
    ]);
    const tools = t.entries("webmcp-tool");
    expect(tools.map((tool) => tool.name)).toEqual([
      "opensesame_identity_read",
    ]);
    // SURFACE-05: the core filters contributions by approved operations.
    expect(tools[0]).toHaveProperty("operationIds", [
      "identity.whoami",
      "identity.admin",
    ]);
    expect(t.entries("tutorial-target").map((d) => d.id)).toEqual([
      "identity.providers",
      "identity.register-idp",
    ]);
    expect(t.entries("tutorial-goal").map((d) => d.id)).toEqual([
      "identity.account.add",
    ]);
    expect(t.entries("tutorial-route")).toEqual([]);
    await handle.dispose();
  });

  it("puts only the Providers tab on the page, and takes it back", async () => {
    expect(enabledIdentityViews()).toEqual([]);
    const t = createTestContext();
    const handle = await getRuntime().capabilityRuntime.activate(t.ctx);
    expect(enabledIdentityViews()).toEqual(["providers"]);
    await handle.dispose();
    expect(enabledIdentityViews()).toEqual([]);
    // Idempotent: a second dispose does not decrement a second time.
    await handle.dispose();
    expect(enabledIdentityViews()).toEqual([]);
  });
});
