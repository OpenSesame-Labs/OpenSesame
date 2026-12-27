/** @vitest-environment jsdom */
import {
  guidanceSeams,
  setGuidanceMode,
} from "@opensesame/app-core/lib/guidance.js";
import { clearNotices, listNotices } from "@opensesame/app-core/lib/notices.js";
import { signalRecommendation } from "@opensesame/app-core/lib/recommendations.js";
import { setSessionTutorialsPaused } from "@opensesame/app-core/lib/tutorial-queue.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import { overlapCast } from "@opensesame/os-domain";
import { act, cleanup, render } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupportController } from "../tutorial/session.js";
import { SupportContext } from "../tutorial/support-context.js";
import { stubSupportController } from "../tutorial/support-controller.test-support.js";
import { Recommender, recommenderSeams } from "./Recommender.js";
import { SetupTipSession } from "./SetupTipSession.js";

/**
 * A support controller whose walkthrough slot can be held and let go: a held
 * slot is what the recommender reads as a walkthrough in progress.
 */
function fakeSupport() {
  const { support, set } = stubSupportController("/vault");
  return {
    controller: support,
    set: (running: boolean) => set({ guideReserved: running }),
  };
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
        <SetupTipSession>
          <Recommender />
        </SetupTipSession>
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
  recommenderSeams.recoveryKeySaved = () => true;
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
    act(() => support.set(true));
    act(() => signalRecommendation("vault.opened"));
    await settle();
    expect(listNotices()).toEqual([]);
    act(() => support.set(false));
    await settle();
    expect(listNotices().map((n) => n.id)).toEqual(["recommend.backups"]);
  });

  it("holds it when the walkthrough starts after the sign-in is heard", async () => {
    const support = fakeSupport();
    mount(support.controller);
    act(() => signalRecommendation("vault.opened"));
    act(() => support.set(true));
    await settle();
    expect(listNotices()).toEqual([]);
    act(() => support.set(false));
    await settle();
    expect(listNotices().map((n) => n.id)).toEqual(["recommend.backups"]);
  });

  it("still drops other acts made during a walkthrough", async () => {
    const support = fakeSupport();
    mount(support.controller);
    act(() => support.set(true));
    act(() => signalRecommendation("item.saved"));
    act(() => support.set(false));
    await settle();
    expect(listNotices()).toEqual([]);
  });

  it("drops it while tips are paused for the session", async () => {
    const support = fakeSupport();
    mount(support.controller);
    setSessionTutorialsPaused(true);
    act(() => support.set(true));
    act(() => signalRecommendation("vault.opened"));
    act(() => support.set(false));
    setSessionTutorialsPaused(false);
    act(() => support.set(false));
    await settle();
    expect(listNotices()).toEqual([]);
  });
});

it("shares the two-topic limit across actions even after clearing the tray", async () => {
  mount(fakeSupport().controller);
  signalRecommendation("vault.opened");
  await settle();
  expect(listNotices().map((notice) => notice.id)).toEqual([
    "recommend.backups",
  ]);
  clearNotices();
  signalRecommendation("password.generated");
  await settle();
  const [setup] = listNotices();
  expect(setup?.open?.to).toBe("/settings/features/password-reset");
  expect(setup?.act?.opens).toBe(true);
  clearNotices();
  signalRecommendation("password.copied");
  await settle();
  expect(listNotices()).toEqual([]);
});

describe("whether a recovery key is saved", () => {
  it("does not count one that was shown and never answered for", () => {
    const snapshot = vaultStore.getSnapshot();
    const record = {
      protectorId: "recovery-1",
      kind: "recovery-key",
      proofStatus: "verified",
    };
    const spy = vi.spyOn(vaultStore, "getSnapshot");
    const read = (unansweredRecoveryKey?: string) => {
      spy.mockReturnValue({
        ...snapshot,
        header: overlapCast({
          protection: { records: [record] },
        }),
        prefs: { ...snapshot.prefs, unansweredRecoveryKey },
      });
      return originalSeams.recoveryKeySaved();
    };
    expect(read("recovery-1")).toBe(false);
    expect(read()).toBe(true);
    spy.mockRestore();
  });
});

it("reserves backup advice for a vault the guest chooses to keep", async () => {
  recommenderSeams.guest = () => true;
  mount(fakeSupport().controller);
  signalRecommendation("item.saved");
  await settle();
  expect(listNotices().map((notice) => notice.id)).not.toContain(
    "recommend.backups",
  );
  clearNotices();
  recommenderSeams.guest = () => false;
  signalRecommendation("vault.opened");
  await settle();
  expect(listNotices().map((notice) => notice.id)).toEqual([
    "recommend.backups",
  ]);
});
