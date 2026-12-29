/** @vitest-environment jsdom */

import {
  forgetGuidanceAnswers,
  guidanceSeams,
} from "@opensesame/app-core/lib/guidance.js";
import * as notices from "@opensesame/app-core/lib/notices.js";
import {
  dequeueTutorial,
  listQueuedTutorials,
  queueTutorial,
  resumeTutorialFromNotice,
} from "@opensesame/app-core/lib/tutorial-queue.js";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";
import type { SupportEngine } from "./engine.js";
import { createSupportController } from "./session-controller.js";
import { stubQueuedResumeEngine } from "./session-controller.queue-resume.test-support.js";
import { QUEUED_RESUME_ROUTE_SETTLE_MS } from "./session-queued-resume.js";

describe("resumeQueuedWalkthrough", () => {
  const originalGuidance = { ...guidanceSeams };
  let stored: string | null = null;

  beforeEach(() => {
    stored = null;
    guidanceSeams.read = () => stored;
    guidanceSeams.write = (value) => {
      stored = value;
    };
    forgetGuidanceAnswers();
  });

  afterEach(() => {
    for (const item of listQueuedTutorials()) dequeueTutorial(item.goalId);
    vi.restoreAllMocks();
    forgetGuidanceAnswers();
    Object.assign(guidanceSeams, originalGuidance);
  });

  const lock = "vault.lock";
  const danger = "settings.danger.review";
  function queued(
    goal: typeof lock | typeof danger,
    loadEngine: () => Promise<SupportEngine>,
    route = "/vault",
  ) {
    const controller = createSupportController({
      loadEngine,
      onLock: () => () => {},
      clearTargets: () => {},
    });
    onTestFinished(() => controller.destroy());
    controller.setRoute(route);
    queueTutorial(goal, { title: goal === lock ? "Lock the vault" : "Danger" });
    return controller;
  }

  function pendingEngine() {
    let resolve!: (engine: SupportEngine) => void;
    const pending = new Promise<SupportEngine>((ready) => {
      resolve = ready;
    });
    return { load: () => pending, resolve };
  }

  function resumeSettings(completedGoal = danger) {
    const engine = stubQueuedResumeEngine(false);
    const run = vi
      .fn<SupportEngine["runGuide"]>()
      .mockResolvedValue({ kind: "completed", goal: completedGoal });
    engine.runGuide = run;
    const controller = queued(danger, () => Promise.resolve(engine));
    controller.setNavigator(() => true);
    expect(
      controller.resumeQueuedWalkthrough(danger, "guide", "/settings"),
    ).toBe(true);
    return { controller, run };
  }

  it("rejects route-less resumes on gate overlay routes", () => {
    const controller = queued(
      lock,
      () => Promise.resolve(stubQueuedResumeEngine(false)),
      "/unlock",
    );
    expect(controller.resumeQueuedWalkthrough(lock, "guide", "")).toBe(false);
    expect(listQueuedTutorials()).toEqual([{ goalId: lock }]);
  });

  it("rejects while another walkthrough is running", async () => {
    const controller = queued(danger, () =>
      Promise.resolve(stubQueuedResumeEngine(true)),
    );
    await controller.open("tutorials");
    await Promise.resolve();
    expect(
      controller.resumeQueuedWalkthrough(danger, "guide", "/settings"),
    ).toBe(false);
    expect(listQueuedTutorials()).toEqual([{ goalId: danger }]);
  });

  it("clears queued resume loading when navigation leaves the tour home route", async () => {
    const { controller, run } = resumeSettings("other-tour");
    controller.setRoute("/vault/item");
    await Promise.resolve();
    await controller.startGuide("other-tour", "authored");
    expect(run).toHaveBeenCalledTimes(1);
    expect(listQueuedTutorials()).toEqual([{ goalId: danger }]);
  });

  it("retains a reminder if the route changes while Resume loads", async () => {
    const { load, resolve } = pendingEngine();
    const controller = queued(danger, load);
    controller.setNavigator(() => true);
    controller.bindTutorialResume((id, guide, home) =>
      controller.resumeQueuedWalkthrough(id, guide, home),
    );
    expect(resumeTutorialFromNotice(danger)).toBe(true);
    controller.setRoute("/vault/item");
    resolve(stubQueuedResumeEngine(false));
    await Promise.resolve();
    await Promise.resolve();
    expect(listQueuedTutorials()).toEqual([{ goalId: danger }]);
  });

  it("does not post agent unavailable when lock cancels a pending engine load", async () => {
    const { load, resolve } = pendingEngine();
    const noticeSpy = vi.spyOn(notices, "setStatusNotice");
    const controller = queued(lock, load);
    expect(controller.resumeQueuedWalkthrough(lock, "guide", "/vault")).toBe(
      true,
    );
    const engine = stubQueuedResumeEngine(false);
    controller.lock();
    resolve(engine);
    await Promise.resolve();
    await Promise.resolve();
    const failureNotices = noticeSpy.mock.calls.filter(
      ([notice]) => notice.id === "support.failure",
    );
    expect(failureNotices).toEqual([]);
    expect(listQueuedTutorials()).toEqual([{ goalId: lock }]);
  });

  it("refuses startGuide while a queued resume waits on the engine", async () => {
    const { load, resolve } = pendingEngine();
    const controller = queued(lock, load);
    const engine = stubQueuedResumeEngine(false);
    const run = vi.spyOn(engine, "runGuide");
    const started = new Promise<void>((start) => {
      run.mockImplementation(() => {
        start();
        return Promise.resolve({ kind: "completed", goal: lock });
      });
    });
    expect(controller.resumeQueuedWalkthrough(lock, "guide", "/vault")).toBe(
      true,
    );
    await controller.startGuide("other-tour", "authored");
    expect(run).not.toHaveBeenCalled();
    resolve(engine);
    await started;
    expect(run).toHaveBeenCalledTimes(1);
    expect(listQueuedTutorials()).toEqual([]);
  });

  it("does not start a stale resume on a later visit to its home", async () => {
    const { controller, run } = resumeSettings();
    controller.setRoute("/vault/item");
    await Promise.resolve();
    controller.setRoute("/settings");
    await Promise.resolve();
    await Promise.resolve();
    expect(run).toHaveBeenCalledTimes(0);
    expect(listQueuedTutorials()).toEqual([{ goalId: danger }]);
  });

  it("holds an off-route resume until route sync settles", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const { controller, run } = resumeSettings();
      await Promise.resolve();
      await Promise.resolve();
      vi.advanceTimersByTime(QUEUED_RESUME_ROUTE_SETTLE_MS - 1);
      expect(run).toHaveBeenCalledTimes(0);
      await controller.startGuide("other-tour", "authored");
      expect(run).toHaveBeenCalledTimes(0);
      controller.setRoute("/settings");
      await Promise.resolve();
      expect(run).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(1);
      expect(run).toHaveBeenCalledTimes(1);
      expect(listQueuedTutorials()).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("abandons a resume when navigation never updates the route", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const { controller, run } = resumeSettings("other-tour");
      await Promise.resolve();
      await Promise.resolve();
      vi.advanceTimersByTime(QUEUED_RESUME_ROUTE_SETTLE_MS);
      expect(run).toHaveBeenCalledTimes(0);
      controller.setRoute("/settings");
      await Promise.resolve();
      expect(run).toHaveBeenCalledTimes(0);
      expect(listQueuedTutorials()).toEqual([{ goalId: danger }]);
      await controller.startGuide("other-tour", "authored");
      expect(run).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("starts a resume when home arrives after the engine is ready", async () => {
    const { controller, run } = resumeSettings();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(run).toHaveBeenCalledTimes(0);
    controller.setRoute("/settings");
    await Promise.resolve();
    expect(run).toHaveBeenCalledTimes(1);
  });
});
