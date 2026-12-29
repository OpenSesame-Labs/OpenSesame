/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  expectLifecycle,
  runtimeOf,
  testRuntimeImport,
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
    const interval = vi.spyOn(globalThis, "setInterval");
    const clear = vi.spyOn(globalThis, "clearInterval");
    const fetcher = vi.spyOn(globalThis, "fetch");
    const t = createTestContext();
    const handle = await getRuntime().capabilityRuntime.activate(t.ctx);

    const [job] = t.entries("background-job");
    expect(job?.id).toBe("tailnet-vault-sync");
    expect(interval).not.toHaveBeenCalled();

    const jobs = new AbortController();
    job?.start(jobs.signal);
    expect(interval).toHaveBeenCalledTimes(1);
    // No vault is paired, so the job has nobody to talk to.
    expect(fetcher).not.toHaveBeenCalled();

    jobs.abort("plan change");
    expect(clear).toHaveBeenCalledTimes(1);
    expect(observer.tailnetSyncState().phase).toBe("off");

    await handle.dispose();
    await handle.dispose();
    expect(interval).toHaveBeenCalledTimes(1);
  });

  it("starts nothing when the job signal is already aborted", async () => {
    const interval = vi.spyOn(globalThis, "setInterval");
    const t = createTestContext();
    const handle = await getRuntime().capabilityRuntime.activate(t.ctx);
    const [job] = t.entries("background-job");
    const stale = new AbortController();
    stale.abort("superseded");
    job?.start(stale.signal);
    expect(interval).not.toHaveBeenCalled();
    await handle.dispose();
  });
});
