/** @vitest-environment jsdom */

import {
  forgetGuidanceAnswers,
  guidanceSeams,
  loadGuidance,
} from "@opensesame/app-core/lib/guidance.js";
import {
  dequeueTutorial,
  listQueuedTutorials,
  queueTutorial,
} from "@opensesame/app-core/lib/tutorial-queue.js";
import { reportGuideActivation } from "@opensesame/app-core/tutorial/registry/targets.js";
import type {
  GuideOutcome,
  GuideRuntimeSnapshot,
} from "@opensesame/guide-runtime";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
} from "vitest";
import { createSupportController } from "./session-controller.js";
import {
  QUEUED_RESUME_PROGRAM,
  stubQueuedResumeEngine,
} from "./session-controller.queue-resume.test-support.js";

/** The lock tour, held on its button. `action` means the wait is still open. */
function lockStepSnapshot(action: boolean): GuideRuntimeSnapshot {
  return {
    status: "waiting",
    goal: "vault.lock",
    index: 2,
    total: 4,
    runId: 1,
    message: null,
    error: null,
    tour: {
      step: 2,
      count: 3,
      kind: "point",
      message: "This is the lock.",
      target: "shell.lock",
      side: "top",
      action,
      degraded: false,
      canBack: true,
    },
  };
}

describe("queued walkthrough completion", () => {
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
    forgetGuidanceAnswers();
    Object.assign(guidanceSeams, originalGuidance);
  });

  const lock = "vault.lock";
  const danger = "settings.danger.review";
  for (const [title, goal, finish, action, answered] of [
    [
      "records a library walkthrough as answered when it completes",
      lock,
      "complete",
      "none",
      true,
    ],
    [
      "records a completed walkthrough after lock clears the engine",
      danger,
      "completeAfterLock",
      "none",
      true,
    ],
    [
      "records the lock walkthrough when its button drove the lock",
      lock,
      "cancel",
      "click",
      true,
    ],
    [
      "keeps the lock walkthrough queued when an incidental lock cancels it",
      lock,
      "cancel",
      "incidental",
      false,
    ],
    [
      "does not record the lock walkthrough when its step is not waiting on the button",
      lock,
      "cancel",
      "notWaiting",
      false,
    ],
    [
      "does not record a different tour when lock cancels it",
      danger,
      "cancel",
      "none",
      false,
    ],
  ] as const) {
    it(title, async () => {
      const engine = stubQueuedResumeEngine(false);
      engine.compileAuthored = () => ({ ...QUEUED_RESUME_PROGRAM, goal });
      let feed: (snapshot: GuideRuntimeSnapshot) => void = () => {};
      engine.subscribeGuide = (listener) => {
        feed = listener;
        return () => {};
      };
      const controller = createSupportController({
        loadEngine: () => Promise.resolve(engine),
        onLock: () => () => {},
        clearTargets: () => {},
      });
      onTestFinished(() => controller.destroy());
      controller.setRoute(goal === lock ? "/vault" : "/settings");
      queueTutorial(goal, {
        title: goal === lock ? "Lock the vault" : "Danger",
      });

      let resolveRun: (outcome: GuideOutcome) => void = () => {};
      const started = new Promise<void>((start) => {
        engine.runGuide = () => {
          // Earlier snapshots would represent an already running tour.
          if (action !== "none")
            feed(lockStepSnapshot(action !== "notWaiting"));
          start();
          return new Promise((resolve) => {
            resolveRun = resolve;
          });
        };
      });
      if (finish === "cancel") {
        engine.cancelGuide = (reason) =>
          resolveRun({ kind: "cancelled", goal, reason });
      }
      const running = controller.startGuide("guide", "authored");
      await started;
      const reminder = [{ goalId: goal }];
      expect(listQueuedTutorials()).toEqual(reminder);
      expect(loadGuidance().tours).toEqual([]);
      if (action === "click" || action === "notWaiting")
        reportGuideActivation("shell.lock");
      if (finish !== "complete") controller.lock();
      if (finish !== "cancel") resolveRun({ kind: "completed", goal });
      await running;
      expect(loadGuidance().tours).toEqual(answered ? [goal] : []);
      expect(listQueuedTutorials()).toEqual(answered ? [] : reminder);
    });
  }
});
