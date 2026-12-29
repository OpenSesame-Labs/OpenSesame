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
  queueTutorial,
  resumeTutorialFromNotice,
  setSessionTutorialsPaused,
} from "@opensesame/app-core/lib/tutorial-queue.js";
import { RESUME_WALKTHROUGH } from "@opensesame/app-core/lib/tutorial-queue-present.js";
import * as targets from "@opensesame/app-core/tutorial/registry/targets.js";
import type { GuideOutcome, GuideTourView } from "@opensesame/guide-runtime";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createSupportController } from "./session.js";
import {
  QUEUED_RESUME_PROGRAM,
  deferred,
  stubQueuedResumeEngine,
} from "./session-controller.queue-resume.test-support.js";
import { stubSupportController } from "./support-controller.test-support.js";
import { useStepAside } from "./tutorial-exit.js";

function tourController(goal: string) {
  const engine = stubQueuedResumeEngine(false);
  const compile = vi.fn((_source: string) => ({
    ...QUEUED_RESUME_PROGRAM,
    goal,
  }));
  const running = deferred<void>();
  // Each controller runs one tour. A stop can arrive before runGuide starts.
  const outcome = deferred<GuideOutcome>();
  engine.compileAuthored = compile;
  engine.runGuide = () => {
    running.resolve();
    return outcome.promise;
  };
  engine.cancelGuide = (reason) =>
    outcome.resolve({ kind: "cancelled", goal, reason });
  const controller = createSupportController({
    loadEngine: () => Promise.resolve(engine),
    onLock: () => () => {},
    clearTargets: () => {},
  });
  return { controller, compile, whenRunning: running.promise };
}

afterEach(() => {
  for (const item of listQueuedTutorials()) dequeueTutorial(item.goalId);
  setSessionTutorialsPaused(false);
  clearNotices();
});

describe("leaving a tour", () => {
  it("queues a person's exit and not a superseded stop", async () => {
    const { controller, whenRunning } = tourController("vault.lock");
    controller.setNavigator(() => true);
    const running = controller.startGuide("guide", "authored");
    await whenRunning;
    controller.stopGuide();
    await running;
    expect(listQueuedTutorials()).toEqual([{ goalId: "vault.lock" }]);
    expect(
      listNotices().some((notice) => notice.id === TUTORIAL_PAUSE_NOTICE),
    ).toBe(false);
    controller.destroy();

    const { controller: other, whenRunning: moved } = tourController(
      "settings.danger.review",
    );
    const leaving = other.startGuide("guide", "authored");
    await moved;
    other.stopGuide("superseded");
    await leaving;
    expect(listQueuedTutorials()).toEqual([{ goalId: "vault.lock" }]);
    other.destroy();
  });

  it("resumes a queued tour from its notice", async () => {
    const { controller, compile, whenRunning } = tourController(
      "settings.danger.review",
    );
    const navigate = vi.fn(() => true);
    controller.setRoute("/vault");
    controller.setNavigator(navigate);
    queueTutorial("settings.danger.review", { title: "Tour Settings: Danger" });
    const unbind = controller.bindTutorialResume((goalId, guide, homeRoute) =>
      controller.resumeQueuedWalkthrough(goalId, guide, homeRoute),
    );
    controller.open("tutorials");
    await Promise.resolve();
    expect(resumeTutorialFromNotice("settings.danger.review")).toBe(true);
    controller.setRoute("/settings");
    unbind();
    await whenRunning;
    expect(navigate.mock.calls).toEqual([["/settings"]]);
    expect(compile).toHaveBeenCalledWith(
      expect.stringContaining("settings.danger.review"),
    );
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
    fireEvent.keyDown(screen.getByRole("button", { name: "Next" }), {
      key: "i",
    });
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
