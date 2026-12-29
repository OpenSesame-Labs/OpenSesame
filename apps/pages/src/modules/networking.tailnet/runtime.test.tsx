/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  expectLifecycle,
  expectObserverJob,
  runtimeOf,
  testRuntimeImport,
  testStaleJob,
} from "../runtime-test-kit.js";
import { createTestContext } from "../test-context.js";

describe("networking.tailnet runtime", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const getRuntime = testRuntimeImport(
    "networking.tailnet",
    () => import("./runtime.js"),
  );

  it("registers the sync job and the Networking feature panel", async () => {
    await expectLifecycle(runtimeOf(getRuntime()), {
      capability: "networking.tailnet",
      kinds: ["background-job", "settings-panel", "shell-wrapper"],
      count: 3,
    });
    const t = createTestContext();
    const handle = await getRuntime().capabilityRuntime.activate(t.ctx);
    expect(t.entries("settings-panel").map((panel) => panel.category)).toEqual([
      "features.feature-networking",
    ]);
    await handle.dispose();
  });

  it("reaches no network on activation", async () => {
    const t = createTestContext();
    const handle = await getRuntime().capabilityRuntime.activate(t.ctx);
    expect(t.egressCalls).toEqual([]);
    expect(t.hydrated).toEqual([]);
    const [wrapper] = t.entries("shell-wrapper");
    const peering = await import("./NativeOidcPeering.js");
    expect(wrapper?.id).toBe("native-oidc-peering");
    expect(wrapper?.Gate).toBe(peering.NativeOidcPeeringGate);
    expect(wrapper?.Wrapper).toBe(peering.NativeOidcPeeringWrapper);
    await handle.dispose();
    await handle.dispose();
  });

  it("runs the sync observer only while its job runs", async () => {
    const observer = await import(
      "@opensesame/app-core/lib/tailnet-sync/observer.js"
    );
    await expectObserverJob(
      runtimeOf(getRuntime()),
      "tailnet-vault-sync",
      () => {
        expect(observer.tailnetSyncState().phase).toBe("off");
      },
    );
  });

  testStaleJob(getRuntime);
});
