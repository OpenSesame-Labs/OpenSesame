/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  expectLifecycle,
  runtimeOf,
  testRuntimeImport,
} from "../runtime-test-kit.js";
import { createTestContext } from "../test-context.js";

describe("support.guided-help runtime", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const getRuntime = testRuntimeImport(
    "support.guided-help",
    () => import("./runtime.js"),
  );

  it("registers the two guidance tools and disposes them (LOAD-09)", async () => {
    await expectLifecycle(runtimeOf(getRuntime()), {
      capability: "support.guided-help",
      kinds: ["shell-wrapper", "webmcp-tool"],
      // two guidance tools + the support tree around the shell
      count: 2 + 1,
    });
  });

  it("tags each tool with the operation the core filters it by", async () => {
    const t = createTestContext();
    const handle = await getRuntime().capabilityRuntime.activate(t.ctx);
    const tools = t.entries("webmcp-tool");
    expect(tools).toMatchObject([
      { name: "opensesame_help", operationId: "client.support" },
      { name: "opensesame_guide_start", operationId: "client.tutorial" },
    ]);
    await handle.dispose();
  });

  it("wraps the shell with the support tree and takes it back", async () => {
    // Through the contribution registry, not an optional port: the port this
    // used to call was never implemented, so it was `undefined` on every
    // real context and the Support key never appeared for an installation
    // that had approved guided help.
    const t = createTestContext();
    const handle = await getRuntime().capabilityRuntime.activate(t.ctx);
    const record = t.registered.find((entry) => entry.kind === "shell-wrapper");
    expect(record?.entry).toMatchObject({ id: "support", order: 10 });
    expect(t.entries("shell-wrapper")[0]?.Wrapper).toBeTypeOf("function");
    expect(t.liveKinds()).toContain("shell-wrapper");
    await handle.dispose();
    expect(t.liveKinds()).not.toContain("shell-wrapper");
    await handle.dispose();
    expect(record?.revokeCalls).toBe(1);
  });
});
