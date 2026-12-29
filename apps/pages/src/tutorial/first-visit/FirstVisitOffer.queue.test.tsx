/** @vitest-environment jsdom */
import {
  forgetSessionAnswers,
  guidanceSeams,
  loadGuidance,
  rememberTourAnswered,
  screenAnsweredThisSession,
  setGuidanceMode,
} from "@opensesame/app-core/lib/guidance.js";
import { clearNotices, listNotices } from "@opensesame/app-core/lib/notices.js";
import {
  dequeueTutorial,
  listQueuedTutorials,
  sessionTutorialsPaused,
  setSessionTutorialsPaused,
} from "@opensesame/app-core/lib/tutorial-queue.js";
import type { GuideRuntimeSnapshot } from "@opensesame/guide-runtime";
import {
  act,
  cleanup,
  fireEvent,
  render,
  within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ToastStack } from "../../components/ToastStack.js";
import type { SupportController } from "../session.js";
import { SupportContext } from "../support-context.js";
import { stubSupportController } from "../support-controller.test-support.js";
import { FirstVisitOffer, firstVisitSeams } from "./FirstVisitOffer.js";

const GATE = { holds: () => true };
const originalGuidance = { ...guidanceSeams };
const originalSeams = { ...firstVisitSeams };
let stored: string | null = null;
let seat: HTMLElement;

function mount(support: SupportController) {
  return render(
    <MemoryRouter>
      <SupportContext.Provider value={support}>
        <ToastStack />
        <FirstVisitOffer />
      </SupportContext.Provider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.useFakeTimers();
  stored = null;
  seat = document.createElement("div");
  seat.dataset.firstVisitOffer = "shell";
  document.body.append(seat);
  guidanceSeams.read = () => stored;
  guidanceSeams.write = (value) => {
    stored = value;
  };
  firstVisitSeams.modalOpen = () => false;
  firstVisitSeams.editing = () => false;
  firstVisitSeams.useGate = () => GATE;
  setGuidanceMode("offer");
  forgetSessionAnswers();
  setSessionTutorialsPaused(false);
  clearNotices();
});

afterEach(() => {
  cleanup();
  seat.remove();
  for (const item of listQueuedTutorials()) dequeueTutorial(item.goalId);
  Object.assign(guidanceSeams, originalGuidance);
  Object.assign(firstVisitSeams, originalSeams);
  setSessionTutorialsPaused(false);
  clearNotices();
  vi.useRealTimers();
});

function settle() {
  act(() => {
    vi.advanceTimersByTime(firstVisitSeams.delayMs + 5);
  });
}

function touring(goal: string): GuideRuntimeSnapshot {
  return {
    status: "running",
    goal,
    index: 0,
    total: 1,
    runId: 1,
    message: null,
    error: null,
    tour: {
      step: 1,
      count: 1,
      kind: "narrate",
      message: "This is the first step.",
      target: null,
      side: null,
      action: false,
      degraded: false,
      canBack: false,
    },
  };
}

describe("declining a first-visit offer", () => {
  it("declines just this story without sending a notification", () => {
    const { support, started } = stubSupportController("/settings/danger");
    mount(support);
    settle();
    fireEvent.click(within(seat).getByRole("button", { name: "Not now" }));
    expect(listNotices()).toEqual([]);
    expect(listQueuedTutorials()).toEqual([]);
    expect(loadGuidance().tours).toEqual(["settings.danger.review"]);
    expect(sessionTutorialsPaused()).toBe(false);
    expect(started).toHaveLength(0);
  });

  it("turns tips off for all screens and remembers the preference", () => {
    const first = mount(stubSupportController("/settings/danger").support);
    settle();
    fireEvent.click(
      within(seat).getByRole("button", { name: "Turn off tips" }),
    );
    expect(loadGuidance()).toMatchObject({ mode: "off", chosen: true });
    expect(listQueuedTutorials()).toEqual([]);
    expect(listNotices()).toEqual([]);
    first.unmount();
    forgetSessionAnswers();
    const again = stubSupportController("/settings/security");
    mount(again.support);
    settle();
    expect(within(seat).queryByRole("complementary")).toBeNull();
    expect(again.started).toHaveLength(0);
  });

  it("never shows a card during a cold resume onto another page", () => {
    const { support, set } = stubSupportController("/settings/danger", {
      guideReserved: true,
    });
    mount(support);
    settle();
    expect(within(seat).queryByRole("complementary")).toBeNull();
    act(() => set({ route: "/settings/security" }));
    settle();
    expect(within(seat).queryByRole("complementary")).toBeNull();
    act(() => set({ guideReserved: false }));
    settle();
    expect(within(seat).queryByRole("complementary")).toBeNull();
  });

  it("pause-all does not supersede a tour this row never asked for", () => {
    const { support, stops } = stubSupportController("/settings/danger");
    mount(support);
    setSessionTutorialsPaused(true);
    expect(stops.count).toBe(0);
  });

  it("does not supersede an accepted tour when the route changes and the session pauses", () => {
    setGuidanceMode("auto");
    const { support, set, stops } = stubSupportController("/settings/danger");
    mount(support);
    settle();
    act(() => set({ guide: touring("settings.danger.review") }));
    const accepted = stops.count;
    act(() => set({ route: "/settings" }));
    act(() => {
      setSessionTutorialsPaused(true);
    });
    expect(stops.count).toBe(accepted);
  });

  it("does not stop a running tour this row did not ask for when the session pauses", () => {
    setGuidanceMode("auto");
    const { support, set, stops } = stubSupportController("/settings/danger");
    mount(support);
    settle();
    act(() => set({ guide: touring("vault.lock") }));
    const beforePause = stops.count;
    act(() => {
      setSessionTutorialsPaused(true);
    });
    expect(stops.count).toBe(beforePause);
  });

  it("pause-all still stops an automatic tour that starts after the engine loads", () => {
    setGuidanceMode("auto");
    const { support, started, set, stops } =
      stubSupportController("/settings/danger");
    mount(support);
    settle();
    expect(started).toHaveLength(1);
    expect(loadGuidance().tours).toEqual([]);
    act(() => {
      setSessionTutorialsPaused(true);
    });
    const stopsWhileLoading = stops.count;
    act(() => set({ guide: touring("settings.danger.review") }));
    expect(stops.count).toBeGreaterThan(stopsWhileLoading);
    expect(stops.reason).toBe("superseded");
    expect(loadGuidance().tours).toEqual([]);
  });

  it("clears an offer already on screen when tutorials may not speak", () => {
    const { support } = stubSupportController("/settings/danger");
    mount(support);
    settle();
    expect(within(seat).getByRole("complementary")).toBeTruthy();
    act(() => {
      setSessionTutorialsPaused(true);
    });
    expect(within(seat).queryByRole("complementary")).toBeNull();
    act(() => {
      setSessionTutorialsPaused(false);
    });
    settle();
    expect(within(seat).getByRole("complementary")).toBeTruthy();
    act(() => {
      setGuidanceMode("off");
    });
    expect(within(seat).queryByRole("complementary")).toBeNull();
  });

  it("says nothing while this session is paused or guidance is off", () => {
    setSessionTutorialsPaused(true);
    setGuidanceMode("auto");
    const paused = stubSupportController("/settings/danger");
    mount(paused.support);
    settle();
    expect(within(seat).queryByRole("complementary")).toBeNull();
    expect(paused.started).toHaveLength(0);
    cleanup();
    setSessionTutorialsPaused(false);
    setGuidanceMode("off");
    const off = stubSupportController("/settings/danger");
    mount(off.support);
    settle();
    expect(off.started).toHaveLength(0);
    expect(listQueuedTutorials()).toEqual([]);
  });
});

/**
 * What a device that never chose a mode gets (ADR 0221): the screen's tour
 * starts on first visit unless a script drives the browser.
 */
const offered = () => within(seat).queryByRole("complementary");

function visit() {
  const { support, started } = stubSupportController("/settings/danger");
  const mounted = render(
    <SupportContext.Provider value={support}>
      <FirstVisitOffer />
    </SupportContext.Provider>,
  );
  act(() => {
    vi.advanceTimersByTime(firstVisitSeams.delayMs + 5);
  });
  return { started, mounted };
}

describe("the first-visit default", () => {
  beforeEach(() => {
    // Undo the outer chosen "offer": these cases start from nothing chosen.
    stored = null;
    firstVisitSeams.driven = () => false;
  });

  it.each([
    ["a new device", null],
    ["an unchosen auto", { mode: "auto", chosen: false }],
    // Left behind by the build that made tutorials opt-in by default.
    ["an unchosen off", { mode: "off", chosen: false }],
  ])("starts the screen's tour itself on %s", (_name, record) => {
    stored = record && JSON.stringify(record);
    const { started } = visit();
    expect(offered()).toBeNull();
    expect(started).toHaveLength(1);
  });

  it("starts a new screen’s tour even after a different walkthrough", () => {
    rememberTourAnswered("vault.item.first");
    const { started } = visit();
    expect(started).toHaveLength(1);
    expect(offered()).toBeNull();
  });

  it("does not consume the editor visit while the previous tour is still loading", () => {
    const { support, set, started } = stubSupportController("/vault");
    mount(support);
    settle();
    expect(started).toHaveLength(1);
    act(() => set({ guideReserved: true, route: "/vault/list" }));
    expect(screenAnsweredThisSession("/vault/list")).toBe(false);
  });

  it("starts at the name if the first account opened before the tour", () => {
    const form = document.createElement("form");
    form.dataset.freshAccount = "true";
    seat.append(form);
    firstVisitSeams.editing = () => true;
    const { support, started } = stubSupportController("/vault/list");
    mount(support);
    settle();
    expect(started).toHaveLength(1);
    expect(started[0]?.source).toContain('focus "item.editor.name"');
    expect(started[0]?.source).not.toContain("navigate");
  });

  it("leaves an account alone once typing has begun", () => {
    const form = document.createElement("form");
    form.dataset.freshAccount = "false";
    seat.append(form);
    firstVisitSeams.editing = () => true;
    const { support, started } = stubSupportController("/vault/list");
    mount(support);
    settle();
    expect(started).toHaveLength(0);
  });

  it("keeps starting on every new screen when a person chose that", () => {
    setGuidanceMode("auto");
    rememberTourAnswered("vault.item.first");
    expect(visit().started).toHaveLength(1);
  });

  it("offers instead of starting when a script drives the browser", () => {
    firstVisitSeams.driven = () => true;
    const { started } = visit();
    expect(started).toHaveLength(0);
    expect(offered()).not.toBeNull();
  });

  it("honours a chosen auto even in a driven browser", () => {
    firstVisitSeams.driven = () => true;
    setGuidanceMode("auto");
    expect(visit().started).toHaveLength(1);
  });

  it("stays quiet when a person chose to be asked first", () => {
    setGuidanceMode("off");
    const { started } = visit();
    expect(started).toHaveLength(0);
    expect(offered()).toBeNull();
  });
});
