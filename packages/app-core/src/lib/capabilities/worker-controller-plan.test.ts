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

const releaseId = "r1abc";
const planDigest = "sha256:plan1";
const connector = "connectors.external/runtime";
const modules = [connector, "vault.passkey-records/runtime"];
const richPlan = plan({
  approvedModules: [connector, "notifications.web-push/worker"],
});
const hello = [{ type: "WORKER_HELLO" }];
const info = { type: "WORKER_INFO", releaseId };
const fullInfo = { ...info, variant: "core-only", scopePath: "/OpenSesame/" };
const ready = { type: "OFFLINE_READY", releaseId, planDigest };
const partial = { ...ready, type: "OFFLINE_PARTIAL" };

function snapshot(
  current = richPlan,
  mode: Parameters<typeof selection>[0] = "selected-only",
) {
  return { plan: current, selection: selection(mode), receipt: null };
}

async function start(current = snapshot(), gate?: Promise<void>) {
  const container = new FakeContainer(CORE_URL);
  const store = new FakeStore(current);
  const { settled } = arm(container, store, undefined, gate);
  await settled();
  expect(container.posted).toEqual(hello);
  const message = (data: Parameters<FakeContainer["emit"]>[1]) =>
    container.emit("message", data);
  return { posted: container.posted, store, settled, message };
}

describe("plan assets and offline status", () => {
  it("checks the release immediately and saves only the latest plan on demand", async () => {
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { posted, message, store, settled } = await start(snapshot(), gate);
    message(info);
    store.set(snapshot(plan({ planDigest: "sha256:next" })));
    await settled();
    expect(posted).toEqual(hello);
    release();
    await gate;
    expect(posted).toHaveLength(2);
    expect(posted[1]).toMatchObject({
      type: "PLAN_ASSETS",
      planDigest: "sha256:next",
    });
  });
  it("posts only the hello that names the release when the selection is shell-only: no plan, no module ids", async () => {
    const { posted, message } = await start(snapshot(richPlan, "shell-only"));
    message(info);
    expect(posted.map((m) => m.type)).toEqual(["WORKER_HELLO"]);
    expect(workerStatus().offlineStatus).toBe("online-only");
  });
  it("asks the worker who it is, then posts module ids only — never a URL or a worker unit", async () => {
    const { posted, message, store, settled } = await start();
    message(fullInfo);
    expect(posted[1]).toEqual({
      type: "PLAN_ASSETS",
      releaseId,
      planDigest,
      moduleIds: ["connectors.external/runtime"],
    });
    expect(JSON.stringify(posted)).not.toMatch(/https?:|\.js/);
    expect(workerStatus()).toMatchObject({
      releaseId,
      offlineStatus: "saving",
    });
    message(ready);
    expect(workerStatus().offlineStatus).toBe("saved");

    // Only a changed plan triggers another post.
    store.set(snapshot());
    await settled();
    expect(posted).toHaveLength(2);
    const changed = plan({ approvedModules: [], planDigest: "sha256:plan2" });
    store.set(snapshot(changed));
    await settled();
    expect(posted[2]).toMatchObject({
      type: "PLAN_ASSETS",
      planDigest: "sha256:plan2",
      moduleIds: [],
    });
  });
  it("reports partial and storage-unavailable outcomes, and re-asks after a release mismatch", async () => {
    const { posted, message } = await start();
    message(fullInfo);
    message({ ...partial, missing: 2 });
    expect(workerStatus().offlineStatus).toBe("partial");
    message({ ...ready, type: "OFFLINE_STORAGE_UNAVAILABLE" });
    expect(workerStatus().offlineStatus).toBe("storage-unavailable");
    message({ type: "PLAN_REJECTED", reason: "release-mismatch" });
    expect(workerStatus().offlineStatus).toBe("online-only");
    expect(workerStatus().diagnostics).toContain(
      "PLAN_REJECTED:release-mismatch",
    );
    expect(posted.at(-1)).toEqual(hello[0]);
  });
  it("ignores messages that are not from the worker vocabulary", async () => {
    const { posted, message } = await start();
    message({ type: "DELETE_EVERYTHING" });
    message({ type: "WORKER_INFO" });
    expect(workerStatus().releaseId).toBe(null);
    expect(posted).toEqual(hello);
  });
});

// A worker stages every module or none. Only readiness for the posted
// release and plan lets the store report the modules as cached offline.
async function saving() {
  const worker = await start(snapshot(plan({ approvedModules: modules })));
  worker.message(fullInfo);
  return worker;
}

describe("saved module ids", () => {
  const next = { ...fullInfo, releaseId: "r2def" };
  it("are the posted plan's modules once the worker says that plan is ready", async () => {
    const { message, store } = await saving();
    expect(workerStatus().savedModuleIds).toEqual([]);
    message(ready);
    expect(workerStatus().savedModuleIds).toEqual(modules);
    expect(store.savedReports.at(-1)).toEqual(modules);
  });
  it("a readiness for another plan saves nothing new, and a partial save saves nothing", async () => {
    const { message, store } = await saving();
    message({ ...partial, missing: 1 });
    message({ ...ready, planDigest: "sha256:some-other-plan" });
    expect(workerStatus().offlineStatus).toBe("saved");
    expect(workerStatus().savedModuleIds).toEqual([]);
    expect(store.savedReports.every((r) => r.length === 0)).toBe(true);
  });
  it("another release starts from nothing saved", async () => {
    const { message } = await saving();
    message(ready);
    message(next);
    expect(workerStatus().savedModuleIds).toEqual([]);
  });
  it("a late readiness from the release that stopped controlling saves nothing", async () => {
    const { message, posted } = await saving();
    message(next);
    expect(posted.at(-1)).toMatchObject({
      type: "PLAN_ASSETS",
      releaseId: "r2def",
    });
    message(ready);
    expect(workerStatus().savedModuleIds).toEqual([]);
    message({ ...ready, releaseId: "r2def" });
    expect(workerStatus().savedModuleIds).toEqual(modules);
  });
  it("switching delivery to shell-only claims nothing saved", async () => {
    const { message, store, settled } = await saving();
    message(ready);
    store.set(snapshot(plan({ approvedModules: modules }), "shell-only"));
    await settled();
    expect(workerStatus()).toMatchObject({
      offlineStatus: "online-only",
      savedModuleIds: [],
    });
    expect(store.savedReports.at(-1)).toEqual([]);
  });
});
