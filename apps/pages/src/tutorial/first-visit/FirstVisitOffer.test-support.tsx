import {
  forgetSessionAnswers,
  guidanceSeams,
  setGuidanceMode,
} from "@opensesame/app-core/lib/guidance.js";
import { clearNotices } from "@opensesame/app-core/lib/notices.js";
import {
  dequeueTutorial,
  listQueuedTutorials,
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
import { afterEach, beforeEach, vi } from "vitest";
import { ToastStack } from "../../components/ToastStack.js";
import type { SupportController, SupportView } from "../session.js";
import { SupportContext } from "../support-context.js";
import { stubSupportController } from "../support-controller.test-support.js";
import { FirstVisitOffer, firstVisitSeams } from "./FirstVisitOffer.js";

// The gate reads the composition, the roads and the install state; none of
// that is what this suite is about, so every requirement holds here.
const GATE = { holds: () => true };

const originalGuidance = { ...guidanceSeams };
const originalSeams = { ...firstVisitSeams };
let stored: string | null = null;
export let seat: HTMLElement;
export const offered = () => within(seat).queryByRole("complementary");
export const choose = (name: string) =>
  fireEvent.click(within(seat).getByRole("button", { name }));

/** The runtime's snapshot while a tour for `goal` is on its first step. */
export function touring(goal: string): GuideRuntimeSnapshot {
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

export const controller = (initial: Partial<SupportView> = {}) =>
  stubSupportController("/settings/danger", initial);

export function mount(
  support: SupportController,
  surface: "offer" | "stack" | "gate" = "offer",
) {
  const stack = surface === "stack";
  const content = (
    <SupportContext.Provider value={support}>
      {stack && <ToastStack />}
      <FirstVisitOffer gateScreen={surface === "gate"} />
    </SupportContext.Provider>
  );
  return render(stack ? <MemoryRouter>{content}</MemoryRouter> : content);
}
export function visit(
  route = "/settings/danger",
  initial: Partial<SupportView> = {},
  surface: "offer" | "stack" = "offer",
) {
  const stub = stubSupportController(route, initial);
  const view = mount(stub.support, surface);
  settle();
  const set = (patch: Partial<SupportView>) => act(() => stub.set(patch));
  return { ...stub, set, unmount: view.unmount };
}
export function settle(delay = firstVisitSeams.delayMs) {
  act(() => {
    vi.advanceTimersByTime(delay + 5);
  });
}
export const store = (value: string | null) => {
  stored = value;
};
export function setupOffers({ shell = true } = {}) {
  beforeEach(() => {
    vi.useFakeTimers();
    stored = null;
    seat = document.createElement("div");
    seat.dataset.firstVisitOffer = "shell";
    if (shell) document.body.append(seat);
    guidanceSeams.read = () => stored;
    guidanceSeams.write = (value) => {
      stored = value;
    };
    firstVisitSeams.modalOpen = () => false;
    firstVisitSeams.editing = () => false;
    firstVisitSeams.useGate = () => GATE;
    // Most of this suite is about the card, which is what `offer` draws.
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
}
