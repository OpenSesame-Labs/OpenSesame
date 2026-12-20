/** @vitest-environment jsdom */
import {
  guidanceSeams,
  setGuidanceMode,
} from "@opensesame/app-core/lib/guidance.js";
import { clearNotices, listNotices } from "@opensesame/app-core/lib/notices.js";
import { signalRecommendation } from "@opensesame/app-core/lib/recommendations.js";
import { setSessionTutorialsPaused } from "@opensesame/app-core/lib/tutorial-queue.js";
import { act, cleanup, render } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupportController } from "../tutorial/session.js";
import { SupportContext } from "../tutorial/support-context.js";
import { Recommender, recommenderSeams } from "./Recommender.js";

/** Just the two parts of the support controller the recommender reads. */
function fakeSupport() {
  const listeners = new Set<() => void>();
  let guide: { status: string } | null = null;
  const controller = {
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    view: () => ({ guideReserved: false, guide }),
  } as unknown as SupportController;
  const set = (status: string | null) => {
    guide = status === null ? null : { status };
    for (const listener of [...listeners]) listener();
  };
  return { controller, set };
}

const originalGuidance = { ...guidanceSeams };
const originalSeams = { ...recommenderSeams };
let stored: string | null = null;

const settle = async () => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(recommenderSeams.delayMs + 5);
  });
};

function mount(controller: SupportController) {
  render(
    <MemoryRouter initialEntries={["/vault"]}>
      <SupportContext.Provider value={controller}>
        <Recommender />
      </SupportContext.Provider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.useFakeTimers();
  stored = null;
  guidanceSeams.read = () => stored;
  guidanceSeams.write = (value) => {
    stored = value;
  };
  setGuidanceMode("auto");
  recommenderSeams.useDevice = () => ({
    featureOn: () => false,
    featureAvailable: () => true,
    integrationDrawn: (id) => id === "backups",
    approved: [],
  });
  recommenderSeams.backupSaved = () => false;
});
afterEach(() => {
  cleanup();
  clearNotices();
  setSessionTutorialsPaused(false);
  Object.assign(guidanceSeams, originalGuidance);
  Object.assign(recommenderSeams, originalSeams);
  vi.useRealTimers();
});

describe("a vault opened under a walkthrough", () => {
  it("holds the backups tip until the walkthrough is over", async () => {
    const support = fakeSupport();
    mount(support.controller);
    act(() => support.set("running"));
    act(() => signalRecommendation("vault.opened"));
    await settle();
    expect(listNotices()).toEqual([]);
    act(() => support.set("completed"));
    await settle();
    expect(listNotices().map((n) => n.id)).toEqual(["recommend.backups"]);
  });

  it("holds it when the walkthrough starts after the sign-in is heard", async () => {
    const support = fakeSupport();
    mount(support.controller);
    act(() => signalRecommendation("vault.opened"));
    act(() => support.set("running"));
    await settle();
    expect(listNotices()).toEqual([]);
    act(() => support.set(null));
    await settle();
    expect(listNotices().map((n) => n.id)).toEqual(["recommend.backups"]);
  });

  it("still drops other acts made during a walkthrough", async () => {
    const support = fakeSupport();
    mount(support.controller);
    act(() => support.set("running"));
    act(() => signalRecommendation("item.saved"));
    act(() => support.set(null));
    await settle();
    expect(listNotices()).toEqual([]);
  });

  it("drops it while tips are paused for the session", async () => {
    const support = fakeSupport();
    mount(support.controller);
    setSessionTutorialsPaused(true);
    act(() => support.set("running"));
    act(() => signalRecommendation("vault.opened"));
    act(() => support.set(null));
    setSessionTutorialsPaused(false);
    act(() => support.set(null));
    await settle();
    expect(listNotices()).toEqual([]);
  });
});
