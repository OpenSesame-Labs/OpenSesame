/** @vitest-environment jsdom */
/**
 * Exit tutorial and Escape both call stopGuide() with no reason, which is a
 * person's exit. Only that reason queues the tour. A stop the offer takes
 * when the screen has moved on is "superseded" and leaves the queue alone.
 */

import { clearNotices, listNotices } from "@opensesame/app-core/lib/notices.js";
import {
  TUTORIAL_PAUSE_NOTICE,
  dequeueTutorial,
  listQueuedTutorials,
  setSessionTutorialsPaused,
} from "@opensesame/app-core/lib/tutorial-queue.js";
import { RESUME_WALKTHROUGH } from "@opensesame/app-core/lib/tutorial-queue-present.js";
import * as targets from "@opensesame/app-core/tutorial/registry/targets.js";
import { GUIDE_LANG_VERSION, type GuideProgram } from "@opensesame/guide-lang";
import type {
  GuideCancelReason,
  GuideOutcome,
  GuideTourView,
} from "@opensesame/guide-runtime";
import type { SupportSession } from "@opensesame/support-agent";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type SupportEngine, createSupportController } from "./session.js";
import { stubSupportController } from "./support-controller.test-support.js";
import { useStepAside } from "./tutorial-exit.js";

const PROGRAM: GuideProgram = {
  version: GUIDE_LANG_VERSION,
  goal: "vault.lock",
  instructions: [{ kind: "end" }],
};

function idleSession(): SupportSession {
  return {
    snapshot: () => ({
      status: "idle",
      messages: [],
      program: null,
      guideError: null,
      grounding: null,
      suggestedQuestions: [],
      thoughts: null,
      computer: [],
      error: null,
      generation: 0,
    }),
    messages: () => [],
    subscribe: () => () => {},
    availability: () => Promise.resolve({ kind: "ready" }),
    ask: () => Promise.resolve(),
    cancel: () => {},
    clear: () => {},
    destroy: () => {},
  };
}

function engineFor(goal: string) {
  const started: string[] = [];
  let pending: GuideCancelReason | null = null;
  let settle: ((outcome: GuideOutcome) => void) | null = null;
  let markRunning: () => void = () => {};
  const whenRunning = new Promise<void>((resolve) => {
    markRunning = resolve;
  });
  const finish = (reason: GuideCancelReason) => {
    const outcome: GuideOutcome = { kind: "cancelled", goal, reason };
    if (settle) settle(outcome);
    else pending = reason;
  };
  const engine: SupportEngine = {
    transport: "none",
    warning: null,
    session: idleSession(),
    compile: () => null,
    compileAuthored: () => ({ ...PROGRAM, goal }),
    runGuide: () => {
      markRunning();
      return new Promise((resolve) => {
        if (pending) {
          resolve({ kind: "cancelled", goal, reason: pending });
          pending = null;
          return;
        }
        settle = resolve;
      });
    },
    nextStep: () => {},
    backStep: () => {},
    restartGuide: () => {},
    pauseGuide: () => {},
    cancelGuide: finish,
    subscribeGuide: () => () => {},
    acquire: () => Promise.resolve({ kind: "acquired" }),
    destroy: () => {},
  };
  return {
    engine,
    started,
    whenRunning,
    stop: finish,
  } satisfies {
    engine: SupportEngine;
    started: string[];
    whenRunning: Promise<void>;
    stop(reason: GuideCancelReason): void;
  };
}

afterEach(() => {
  for (const item of listQueuedTutorials()) dequeueTutorial(item.goalId);
  setSessionTutorialsPaused(false);
  clearNotices();
});

describe("leaving a tour", () => {
  it("queues a person's exit and not a superseded stop", async () => {
    const user = engineFor("vault.lock");
    const controller = createSupportController({
      loadEngine: () => Promise.resolve(user.engine),
      onLock: () => () => {},
      clearTargets: () => {},
    });
    const navigated: string[] = [];
    controller.setNavigator((route) => {
      navigated.push(route);
      return true;
    });
    const running = controller.startGuide("guide", "authored");
    await user.whenRunning;
    controller.stopGuide();
    await running;
    expect(listQueuedTutorials()).toEqual([{ goalId: "vault.lock" }]);
    expect(
      listNotices().some((notice) => notice.id === TUTORIAL_PAUSE_NOTICE),
    ).toBe(false);
    controller.destroy();

    const moved = engineFor("settings.danger.review");
    const other = createSupportController({
      loadEngine: () => Promise.resolve(moved.engine),
      onLock: () => () => {},
      clearTargets: () => {},
    });
    const leaving = other.startGuide("guide", "authored");
    await moved.whenRunning;
    other.stopGuide("superseded");
    await leaving;
    expect(listQueuedTutorials()).toEqual([{ goalId: "vault.lock" }]);
    other.destroy();
    void user.started;
    void navigated;
  });

  it("resumes a queued tour from its notice", async () => {
    const home = engineFor("settings.danger.review");
    const started: string[] = [];
    home.engine.compileAuthored = (source) => {
      started.push(source);
      return { ...PROGRAM, goal: "settings.danger.review" };
    };
    const controller = createSupportController({
      loadEngine: () => Promise.resolve(home.engine),
      onLock: () => () => {},
      clearTargets: () => {},
    });
    const navigated: string[] = [];
    controller.setRoute("/vault");
    controller.setNavigator((route) => {
      navigated.push(route);
      return true;
    });
    const { queueTutorial, resumeTutorialFromNotice } = await import(
      "@opensesame/app-core/lib/tutorial-queue.js"
    );
    queueTutorial("settings.danger.review", { title: "Tour Settings: Danger" });
    const unbind = controller.bindTutorialResume((goalId, guide, homeRoute) =>
      controller.resumeQueuedWalkthrough(goalId, guide, homeRoute),
    );
    controller.open("tutorials");
    await Promise.resolve();
    expect(resumeTutorialFromNotice("settings.danger.review")).toBe(true);
    controller.setRoute("/settings");
    unbind();
    await home.whenRunning;
    expect(navigated).toEqual(["/settings"]);
    expect(
      started.some((source) => source.includes("settings.danger.review")),
    ).toBe(true);
    expect(
      listNotices().some((notice) => notice.act?.label === RESUME_WALKTHROUGH),
    ).toBe(false);
    controller.destroy();
  });
});

describe("a tour gives way to the person", () => {
  afterEach(cleanup);
  // Its guide points at the Lock key and nothing else.
  const GOAL = "vault.lock";
  const opening = {
    step: 1,
    count: 2,
    kind: "narrate",
    message: "Lock the vault.",
    target: null,
    side: "bottom",
    action: false,
    degraded: false,
    canBack: false,
  } satisfies GuideTourView;

  function Page({
    support,
    route,
    tour,
    goal,
  }: {
    support: ReturnType<typeof stubSupportController>["support"];
    route: string;
    tour: GuideTourView;
    goal: string;
  }) {
    useStepAside(support, goal, tour, route);
    return (
      <>
        <button type="button">New item</button>
        <p>Words</p>
        <div className="coach">
          <button type="button">Next</button>
        </div>
      </>
    );
  }
  function page(tour: GuideTourView = opening, start = "/vault", goal = GOAL) {
    const { support, stops } = stubSupportController("/vault");
    const at = (route: string) => (
      <Page support={support} route={route} tour={tour} goal={goal} />
    );
    const { rerender } = render(at(start));
    return { stops, go: (route: string) => rerender(at(route)) };
  }
  const press = (name: string) => {
    const element = screen.getByText(name);
    fireEvent.pointerDown(element);
    fireEvent.click(element);
  };

  it("leaves when its opening words are passed over for a control", () => {
    const { stops } = page();
    press("Words");
    press("Next");
    expect(stops.count).toBe(0);
    press("New item");
    expect(stops).toEqual({ count: 1, reason: "user" });
  });

  it("stays for a press on the control it points at", () => {
    const { stops, go } = page();
    vi.spyOn(targets, "resolveGuideTargetElement").mockImplementation((id) =>
      id === "shell.lock" ? screen.getByText("New item") : null,
    );
    press("New item");
    go("/identity");
    expect(stops.count).toBe(0);
    vi.restoreAllMocks();
  });

  it("does not follow the person into another section", () => {
    const { stops, go } = page({ ...opening, step: 2, target: "shell.lock" });
    press("New item");
    expect(stops.count).toBe(0);
    // Within the section the tour is about, it goes on.
    go("/vault/health");
    expect(stops.count).toBe(0);
    go("/identity");
    expect(stops).toEqual({ count: 1, reason: "user" });
  });

  it("leaves for a shortcut pressed while its card holds the keyboard", () => {
    const { stops, go } = page();
    fireEvent.keyDown(screen.getByText("Next"), { key: "i" });
    go("/identity");
    expect(stops.count).toBe(1);
  });

  it("stays when the person gets themselves where it was going", () => {
    const step = { ...opening, step: 2, target: "shell.lock" };
    const { stops, go } = page(step, "/vault", "settings.security.review");
    press("New item");
    go("/settings");
    expect(stops.count).toBe(0);
  });

  it("goes on from the create page into the vault it made", () => {
    const { stops, go } = page({ ...opening, step: 3 }, "/unlock/door");
    press("New item");
    go("/vault");
    expect(stops.count).toBe(0);
  });

  it("stays when it changed the section itself", () => {
    const { stops, go } = page({ ...opening, step: 2 });
    press("New item");
    press("Next");
    go("/settings");
    expect(stops.count).toBe(0);
  });
});
