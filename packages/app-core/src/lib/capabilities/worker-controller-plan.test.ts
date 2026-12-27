import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  CORE_URL,
  FakeContainer,
  FakeStore,
  arm,
  installSeams,
  plan,
  restoreSeams,
  selection,
} from "./worker/test-harness.js";
import { workerStatus } from "./worker-controller.js";

beforeEach(installSeams);
afterEach(restoreSeams);

describe("plan assets and offline status", () => {
  const richPlan = plan({
    approvedModules: [
      "connectors.external/runtime",
      "notifications.web-push/worker",
    ],
  });

  it("checks the release immediately and saves only the latest plan on demand", async () => {
    const container = new FakeContainer(CORE_URL);
    const current = {
      plan: richPlan,
      selection: selection("selected-only"),
      receipt: null,
    };
    const store = new FakeStore(current);
    let start = () => {};
    const ready = new Promise<void>((resolve) => {
      start = () => resolve();
    });
    const { settled } = arm(container, store, undefined, ready);
    await settled();
    container.emit("message", { type: "WORKER_INFO", releaseId: "r1abc" });
    store.set({ ...current, plan: plan({ planDigest: "sha256:next" }) });
    await settled();
    expect(container.posted).toEqual([{ type: "WORKER_HELLO" }]);
    start();
    await ready;
    expect(container.posted).toHaveLength(2);
    expect(container.posted[1]).toMatchObject({
      type: "PLAN_ASSETS",
      planDigest: "sha256:next",
    });
  });

  it("posts only the hello that names the release when the selection is shell-only: no plan, no module ids", async () => {
    const container = new FakeContainer(CORE_URL);
    const store = new FakeStore({
      plan: richPlan,
      selection: selection("shell-only"),
      receipt: null,
    });
    const { settled } = arm(container, store);
    await settled();
    expect(container.posted).toEqual([{ type: "WORKER_HELLO" }]);
    container.emit("message", { type: "WORKER_INFO", releaseId: "r1abc" });
    expect(container.posted.map((m) => m.type)).toEqual(["WORKER_HELLO"]);
    expect(workerStatus().offlineStatus).toBe("online-only");
  });

  it("asks the worker who it is, then posts module ids only — never a URL or a worker unit", async () => {
    const container = new FakeContainer(CORE_URL);
    const store = new FakeStore({
      plan: richPlan,
      selection: selection("selected-only"),
      receipt: null,
    });
    const { settled } = arm(container, store);
    await settled();
    expect(container.posted).toEqual([{ type: "WORKER_HELLO" }]);
    container.emit("message", {
      type: "WORKER_INFO",
      releaseId: "r1abc",
      variant: "core-only",
      scopePath: "/OpenSesame/",
    });
    expect(container.posted[1]).toEqual({
      type: "PLAN_ASSETS",
      releaseId: "r1abc",
      planDigest: "sha256:plan1",
      moduleIds: ["connectors.external/runtime"],
    });
    expect(JSON.stringify(container.posted)).not.toMatch(/https?:|\.js/);
    expect(workerStatus()).toMatchObject({
      releaseId: "r1abc",
      offlineStatus: "saving",
    });

    container.emit("message", {
      type: "OFFLINE_READY",
      releaseId: "r1abc",
      planDigest: "sha256:plan1",
    });
    expect(workerStatus().offlineStatus).toBe("saved");

    // The same plan again is not re-posted; a changed one is.
    store.set({
      plan: richPlan,
      selection: selection("selected-only"),
      receipt: null,
    });
    await settled();
    expect(container.posted).toHaveLength(2);
    store.set({
      plan: plan({ approvedModules: [], planDigest: "sha256:plan2" }),
      selection: selection("selected-only"),
      receipt: null,
    });
    await settled();
    expect(container.posted[2]).toMatchObject({
      type: "PLAN_ASSETS",
      planDigest: "sha256:plan2",
      moduleIds: [],
    });
  });

  it("reports partial and storage-unavailable outcomes, and re-asks after a release mismatch", async () => {
    const container = new FakeContainer(CORE_URL);
    const store = new FakeStore({
      plan: richPlan,
      selection: selection("selected-only"),
      receipt: null,
    });
    const { settled } = arm(container, store);
    await settled();
    container.emit("message", {
      type: "WORKER_INFO",
      releaseId: "r1abc",
      variant: "core-only",
      scopePath: "/OpenSesame/",
    });
    container.emit("message", {
      type: "OFFLINE_PARTIAL",
      releaseId: "r1abc",
      planDigest: "sha256:plan1",
      missing: 2,
    });
    expect(workerStatus().offlineStatus).toBe("partial");
    container.emit("message", {
      type: "OFFLINE_STORAGE_UNAVAILABLE",
      releaseId: "r1abc",
      planDigest: "sha256:plan1",
    });
    expect(workerStatus().offlineStatus).toBe("storage-unavailable");

    container.emit("message", {
      type: "PLAN_REJECTED",
      reason: "release-mismatch",
    });
    expect(workerStatus().offlineStatus).toBe("online-only");
    expect(workerStatus().diagnostics).toContain(
      "PLAN_REJECTED:release-mismatch",
    );
    expect(container.posted.at(-1)).toEqual({ type: "WORKER_HELLO" });
  });

  it("ignores messages that are not from the worker vocabulary", async () => {
    const container = new FakeContainer(CORE_URL);
    const store = new FakeStore({
      plan: richPlan,
      selection: selection("selected-only"),
      receipt: null,
    });
    const { settled } = arm(container, store);
    await settled();
    container.emit("message", { type: "DELETE_EVERYTHING" });
    container.emit("message", { type: "WORKER_INFO" });
    expect(workerStatus().releaseId).toBe(null);
    expect(container.posted).toEqual([{ type: "WORKER_HELLO" }]);
  });
});

/**
 * What the worker saved for offline use, module by module (carried from
 * #470's cached status). The worker stages a plan all or nothing, so an
 * `OFFLINE_READY` for the plan the page posted means every module in it is
 * saved; the controller reports that set back to the store, which projects
 * it as `cached-offline` without resolving.
 */

const MODULES = [
  "connectors.external/runtime",
  "vault.passkey-records/runtime",
];

async function saving(
  delivery: "selected-only" | "shell-only" = "selected-only",
) {
  const container = new FakeContainer(CORE_URL);
  const store = new FakeStore({
    plan: plan({ approvedModules: MODULES }),
    selection: selection(delivery),
    receipt: null,
  });
  const { settled } = arm(container, store);
  await settled();
  container.emit("message", {
    type: "WORKER_INFO",
    releaseId: "r1abc",
    variant: "core-only",
    scopePath: "/OpenSesame/",
  });
  return { container, store, settled };
}

describe("saved module ids", () => {
  it("are the posted plan's modules once the worker says that plan is ready", async () => {
    const { container, store } = await saving();
    expect(workerStatus().savedModuleIds).toEqual([]);
    container.emit("message", {
      type: "OFFLINE_READY",
      releaseId: "r1abc",
      planDigest: "sha256:plan1",
    });
    expect(workerStatus().savedModuleIds).toEqual(MODULES);
    expect(store.savedReports.at(-1)).toEqual(MODULES);
  });

  it("a readiness for another plan saves nothing new, and a partial save saves nothing", async () => {
    const { container, store } = await saving();
    container.emit("message", {
      type: "OFFLINE_PARTIAL",
      releaseId: "r1abc",
      planDigest: "sha256:plan1",
      missing: 1,
    });
    container.emit("message", {
      type: "OFFLINE_READY",
      releaseId: "r1abc",
      planDigest: "sha256:some-other-plan",
    });
    expect(workerStatus().offlineStatus).toBe("saved");
    expect(workerStatus().savedModuleIds).toEqual([]);
    expect(store.savedReports.every((r) => r.length === 0)).toBe(true);
  });

  it("another release starts from nothing saved", async () => {
    const { container } = await saving();
    container.emit("message", {
      type: "OFFLINE_READY",
      releaseId: "r1abc",
      planDigest: "sha256:plan1",
    });
    container.emit("message", {
      type: "WORKER_INFO",
      releaseId: "r2def",
      variant: "core-only",
      scopePath: "/OpenSesame/",
    });
    expect(workerStatus().savedModuleIds).toEqual([]);
  });

  it("a late readiness from the release that stopped controlling saves nothing", async () => {
    const { container } = await saving();
    container.emit("message", {
      type: "WORKER_INFO",
      releaseId: "r2def",
      variant: "core-only",
      scopePath: "/OpenSesame/",
    });
    // The same plan is posted again, now to r2def; r1abc answers late.
    expect(container.posted.at(-1)).toMatchObject({
      type: "PLAN_ASSETS",
      releaseId: "r2def",
    });
    container.emit("message", {
      type: "OFFLINE_READY",
      releaseId: "r1abc",
      planDigest: "sha256:plan1",
    });
    expect(workerStatus().savedModuleIds).toEqual([]);
    container.emit("message", {
      type: "OFFLINE_READY",
      releaseId: "r2def",
      planDigest: "sha256:plan1",
    });
    expect(workerStatus().savedModuleIds).toEqual(MODULES);
  });

  it("switching delivery to shell-only claims nothing saved", async () => {
    const { container, store, settled } = await saving();
    container.emit("message", {
      type: "OFFLINE_READY",
      releaseId: "r1abc",
      planDigest: "sha256:plan1",
    });
    store.set({
      plan: plan({ approvedModules: MODULES }),
      selection: selection("shell-only"),
      receipt: null,
    });
    await settled();
    expect(workerStatus()).toMatchObject({
      offlineStatus: "online-only",
      savedModuleIds: [],
    });
    expect(store.savedReports.at(-1)).toEqual([]);
  });
});
