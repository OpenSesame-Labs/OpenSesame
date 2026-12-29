/** @vitest-environment jsdom */

import { clearNotices, listNotices } from "@opensesame/app-core/lib/notices.js";
import type { GuideRuntimeSnapshot } from "@opensesame/guide-runtime";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SupportEngine } from "./engine.js";
import { guideSnapshotActive } from "./guide-snapshot-active.js";
import {
  controllerFor,
  deferred,
  stubQueuedResumeEngine,
} from "./session-controller.queue-resume.test-support.js";
import { SUPPORT_ERROR_TEXT, UNEXPECTED_TEXT } from "./ui/messages.js";

afterEach(() => {
  clearNotices();
});

function failures(): string[] {
  return listNotices()
    .filter((notice) => notice.id === "support.failure")
    .map((notice) => notice.body);
}

function pendingController() {
  const { promise, resolve } = deferred<SupportEngine>();
  const engine = stubQueuedResumeEngine(false);
  const controller = controllerFor(() => promise);
  return { controller, engine, load: () => resolve(engine) };
}

describe("session generation around engine load", () => {
  it("writes nothing when lock clears the session during ask", async () => {
    const { controller, load } = pendingController();
    const asking = controller.ask("How do I lock the vault?");
    expect(controller.view().transcript.map((entry) => entry.kind)).toEqual([
      "question",
    ]);
    controller.lock();
    expect(controller.view().transcript).toEqual([]);
    load();
    await asking;
    expect(controller.view().transcript).toEqual([]);
    expect(failures()).toEqual([]);
    expect(failures()).not.toContain(SUPPORT_ERROR_TEXT.AGENT_UNAVAILABLE);
  });

  it("keeps the unexpected-load notice and does not add agent unavailable", async () => {
    const controller = controllerFor(() =>
      Promise.reject(new Error("load failed")),
    );
    await controller.startGuide("vault.lock", "authored");
    expect(failures()).toEqual([UNEXPECTED_TEXT]);
  });

  it("runs one guide when two starts share one engine load", async () => {
    const { controller, engine, load } = pendingController();
    const run = vi.spyOn(engine, "runGuide");
    const first = controller.startGuide("vault.lock", "authored");
    expect(controller.view().guideReserved).toBe(true);
    expect(controller.resumeQueuedWalkthrough("vault.lock", "guide", "")).toBe(
      false,
    );
    const second = controller.startGuide("vault.lock", "authored");
    load();
    await Promise.all([first, second]);
    expect(run).toHaveBeenCalledTimes(1);
    expect(controller.view().guideReserved).toBe(false);
  });

  it("drops an obsolete automatic tour before it can navigate", async () => {
    const engine = stubQueuedResumeEngine(false);
    const run = vi.spyOn(engine, "runGuide");
    const controller = controllerFor(async () => engine);
    const starting = controller.startGuide(
      "vault.lock",
      "authored",
      () => controller.view().route === "/vault",
    );
    controller.setRoute("/settings");
    await starting;
    expect(run).toHaveBeenCalledTimes(0);
    expect(controller.view().guideReserved).toBe(false);
    expect(failures()).toEqual([]);
  });

  it("does not notify or run a guide when lock wins the load", async () => {
    const { controller, engine, load } = pendingController();
    const run = vi.spyOn(engine, "runGuide");
    const destroy = vi.spyOn(engine, "destroy");
    const starting = controller.startGuide("vault.lock", "authored");
    controller.lock();
    load();
    await starting;
    expect(run).toHaveBeenCalledTimes(0);
    expect(controller.view().guideReserved).toBe(false);
    expect(destroy).toHaveBeenCalledTimes(1);
    expect(failures()).toEqual([]);
  });
});

const done: GuideRuntimeSnapshot = {
  status: "done",
  goal: "vault.lock",
  index: 1,
  total: 1,
  runId: 1,
  message: "Done.",
  error: null,
  tour: null,
};

describe("guideSnapshotActive", () => {
  it("treats terminal snapshots as idle", () => {
    expect(guideSnapshotActive(null)).toBe(false);
    expect(guideSnapshotActive(done)).toBe(false);
    expect(
      guideSnapshotActive({
        ...done,
        status: "failed",
        error: { code: "VAULT_LOCKED", detail: "vault.lock" },
      }),
    ).toBe(false);
  });

  it("treats in-flight statuses as active", () => {
    for (const status of ["running", "waiting", "paused"] as const) {
      expect(guideSnapshotActive({ ...done, status })).toBe(true);
    }
  });
});

describe("startGuide after a terminal snapshot", () => {
  it("starts another tour when the previous run left status done", async () => {
    const engine = stubQueuedResumeEngine(false);
    engine.subscribeGuide = (listener) => {
      listener({ ...done, index: 0, message: null });
      return () => {};
    };
    const run = vi.spyOn(engine, "runGuide");
    const controller = controllerFor(() => Promise.resolve(engine));
    await controller.open("tutorials");
    await Promise.resolve();
    expect(controller.view().guide?.status).toBe("done");
    await controller.startGuide("vault.lock", "authored");
    await Promise.resolve();
    expect(run).toHaveBeenCalledTimes(1);
  });
});
