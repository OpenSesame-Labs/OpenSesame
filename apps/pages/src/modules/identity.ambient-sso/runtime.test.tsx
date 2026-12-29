import {
  deployedAmbientPolicy,
  resetDeployedAmbientPolicy,
} from "@opensesame/app-core/lib/ambient-auth/runtime.js";
/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  expectLifecycle,
  runtimeOf,
  testRuntimeImport,
} from "../runtime-test-kit.js";
import { createTestContext } from "../test-context.js";

describe("identity.ambient-sso runtime", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    resetDeployedAmbientPolicy();
  });

  const getRuntime = testRuntimeImport(
    "identity.ambient-sso",
    () => import("./runtime.js"),
  );

  it("registers the boot job and disposes it (LOAD-09)", async () => {
    await expectLifecycle(runtimeOf(getRuntime()), {
      capability: "identity.ambient-sso",
      kinds: ["background-job", "settings-panel"],
      count: 2,
    });
  });

  it("does not evaluate the boot until the job is started", async () => {
    getRuntime().resetAmbientBootForTest();
    const run = vi.fn();
    const original = getRuntime().ambientRuntimeSeams.runAmbientAuthBoot;
    const denied = getRuntime().ambientRuntimeSeams.externalServicesDenied;
    getRuntime().ambientRuntimeSeams.runAmbientAuthBoot = run;
    getRuntime().ambientRuntimeSeams.externalServicesDenied = () => false;
    try {
      const t = createTestContext();
      const handle = await getRuntime().capabilityRuntime.activate(t.ctx);
      const [job] = t.entries("background-job");
      expect(job?.id).toBe("ambient-auth-boot");
      expect(run).not.toHaveBeenCalled();

      job?.start(new AbortController().signal);
      expect(run).toHaveBeenCalledTimes(1);
      expect(run.mock.calls[0]?.[0]).toMatchObject({ hasAuthCallback: false });

      // An aborted lease reaches no provider at all.
      run.mockClear();
      const aborted = new AbortController();
      aborted.abort("disabled");
      job?.start(aborted.signal);
      expect(run).not.toHaveBeenCalled();
      await handle.dispose();
    } finally {
      getRuntime().ambientRuntimeSeams.runAmbientAuthBoot = original;
      getRuntime().ambientRuntimeSeams.externalServicesDenied = denied;
    }
  });

  it("boots once per document, however often the plan re-activates it", async () => {
    getRuntime().resetAmbientBootForTest();
    const run = vi.fn();
    const original = getRuntime().ambientRuntimeSeams.runAmbientAuthBoot;
    const denied = getRuntime().ambientRuntimeSeams.externalServicesDenied;
    getRuntime().ambientRuntimeSeams.runAmbientAuthBoot = run;
    getRuntime().ambientRuntimeSeams.externalServicesDenied = () => false;
    try {
      for (let generation = 0; generation < 3; generation += 1) {
        const t = createTestContext();
        const handle = await getRuntime().capabilityRuntime.activate(t.ctx);
        t.entries("background-job")[0]?.start(new AbortController().signal);
        await handle.dispose();
      }
      expect(run).toHaveBeenCalledTimes(1);
    } finally {
      getRuntime().ambientRuntimeSeams.runAmbientAuthBoot = original;
      getRuntime().ambientRuntimeSeams.externalServicesDenied = denied;
    }
  });

  it("makes no automatic call when the plan does not allow external services, and does not retry later", async () => {
    getRuntime().resetAmbientBootForTest();
    const run = vi.fn();
    const original = { ...getRuntime().ambientRuntimeSeams };
    Object.assign(getRuntime().ambientRuntimeSeams, {
      runAmbientAuthBoot: run,
      externalServicesDenied: () => true,
    });
    try {
      const t = createTestContext();
      const handle = await getRuntime().capabilityRuntime.activate(t.ctx);
      t.entries("background-job")[0]?.start(new AbortController().signal);
      expect(run).not.toHaveBeenCalled();
      await handle.dispose();
      // A policy that relaxes later does not start a boot mid-session.
      getRuntime().ambientRuntimeSeams.externalServicesDenied = () => false;
      const again = await getRuntime().capabilityRuntime.activate(t.ctx);
      t.entries("background-job").at(-1)?.start(new AbortController().signal);
      expect(run).not.toHaveBeenCalled();
      await again.dispose();
    } finally {
      Object.assign(getRuntime().ambientRuntimeSeams, original);
    }
  });

  it("applies the deployment policy only while active", async () => {
    expect(deployedAmbientPolicy()).toBeUndefined();
    const t = createTestContext({
      runtimeConfig: { ambientAuth: { mode: "returning-user" } },
    });
    const handle = await getRuntime().capabilityRuntime.activate(t.ctx);
    expect(deployedAmbientPolicy()).toEqual({ mode: "returning-user" });
    await handle.dispose();
    expect(deployedAmbientPolicy()).toBeUndefined();
    await handle.dispose();
    expect(deployedAmbientPolicy()).toBeUndefined();
  });

  it("contributes the Security panel and revokes it on dispose", async () => {
    const t = createTestContext();
    const handle = await getRuntime().capabilityRuntime.activate(t.ctx);
    const panel = t.registered.find((r) => r.kind === "settings-panel");
    expect(panel?.entry).toMatchObject({
      id: "ambient-auth",
      category: "security",
    });
    expect(panel?.revoked).toBe(false);
    await handle.dispose();
    expect(panel?.revoked).toBe(true);
    await handle.dispose();
    expect(panel?.revoked).toBe(true);
  });
});
