/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  expectLifecycle,
  runtimeOf,
  testRuntimeImport,
} from "../runtime-test-kit.js";
import { createTestContext } from "../test-context.js";

describe("backup.git-remote runtime", () => {
  afterEach(() => {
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
    const interval = vi.spyOn(globalThis, "setInterval");
    const clear = vi.spyOn(globalThis, "clearInterval");
    const t = createTestContext();
    const handle = await getRuntime().capabilityRuntime.activate(t.ctx);

    // Registering the job does not start it: the core decides when.
    const [job] = t.entries("background-job");
    expect(job?.id).toBe("vault-backup-observer");
    expect(interval).not.toHaveBeenCalled();

    const jobs = new AbortController();
    job?.start(jobs.signal);
    expect(interval).toHaveBeenCalledTimes(1);

    // The job's own signal stops it without anyone disposing the module.
    jobs.abort("plan change");
    expect(clear).toHaveBeenCalledTimes(1);

    // Disposal is idempotent and never re-starts anything.
    await handle.dispose();
    await handle.dispose();
    expect(interval).toHaveBeenCalledTimes(1);
    observer.stopVaultBackupObserver();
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
    vi.unstubAllGlobals();
    await handle.dispose();
  });
});
