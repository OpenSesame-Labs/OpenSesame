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

describe("backup.git-remote runtime", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function allowExternalServices(allowed: boolean) {
    const { backupEgressGate } = await import(
      "@opensesame/app-core/lib/backup-egress-gate.js"
    );
    vi.spyOn(backupEgressGate, "allowed").mockReturnValue(allowed);
  }

  const getRuntime = testRuntimeImport(
    "backup.git-remote",
    () => import("./runtime.js"),
  );

  it("registers only the observer job (LOAD-09)", async () => {
    await expectLifecycle(runtimeOf(getRuntime()), {
      capability: "backup.git-remote",
      kinds: ["background-job"],
      count: 1,
    });
  });

  it("adds no settings category: Capabilities draws the Backups tiles", async () => {
    const t = createTestContext();
    const handle = await getRuntime().capabilityRuntime.activate(t.ctx);
    expect(t.entries("settings-category")).toEqual([]);
    expect(t.hydrated).toEqual([]);
    expect(t.egressCalls).toEqual([]);
    await handle.dispose();
  });

  it("runs the backup observer only while active, and starts nothing on activate", async () => {
    const observer = await import(
      "@opensesame/app-core/lib/vault-backup-observer.js"
    );
    await allowExternalServices(true);
    try {
      await expectObserverJob(runtimeOf(getRuntime()), "vault-backup-observer");
    } finally {
      observer.stopVaultBackupObserver();
    }
  });

  testStaleJob(getRuntime);

  it("holds the observer off while the plan denies external services", async () => {
    await allowExternalServices(false);
    const interval = vi.spyOn(globalThis, "setInterval");
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const t = createTestContext();
    const handle = await getRuntime().capabilityRuntime.activate(t.ctx);
    const [job] = t.entries("background-job");
    job?.start(new AbortController().signal);
    expect(interval).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    await handle.dispose();
  });
});
