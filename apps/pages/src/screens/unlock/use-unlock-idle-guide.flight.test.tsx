/**
 * @vitest-environment jsdom
 * A guide start that outlives the effect that asked for it. The unlock
 * screen must not be left without a later idle wait because a busy, enabled,
 * route or support change landed while the engine was loading.
 */

import {
  forgetSessionAnswers,
  guidanceSeams,
} from "@opensesame/app-core/lib/guidance.js";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SupportContext } from "../../tutorial/support-context.js";
import {
  type StartedGuide,
  stubSupportController,
} from "../../tutorial/support-controller.test-support.js";
import {
  clearUnlockIdleGuideSuppressionForTests,
  unlockIdleGuideSuppressedThisSession,
  useUnlockIdleGuide,
} from "./use-unlock-idle-guide.js";

function Harness({ enabled, busy }: { enabled: boolean; busy: boolean }) {
  useUnlockIdleGuide({ enabled, busy });
  return null;
}

describe("useUnlockIdleGuide, a start that outlives its effect", () => {
  const original = { ...guidanceSeams };
  let calls = 0;
  let finish: () => void = () => undefined;

  /** The first start waits on the engine; later ones never settle. */
  function slowFirstStart(
    set: ReturnType<typeof stubSupportController>["set"],
  ) {
    calls = 0;
    return (
      _source: string,
      _origin: StartedGuide["origin"],
      _wanted?: () => boolean,
    ) => {
      calls += 1;
      if (calls > 1) return new Promise<void>(() => undefined);
      set({ guideReserved: true });
      return new Promise<void>((resolve) => {
        finish = () => {
          set({ guideReserved: false, guide: null });
          resolve();
        };
      });
    };
  }

  beforeEach(() => {
    vi.useFakeTimers();
    guidanceSeams.read = () => null;
    guidanceSeams.write = () => undefined;
    forgetSessionAnswers();
    clearUnlockIdleGuideSuppressionForTests();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    Object.assign(guidanceSeams, original);
  });

  it("arms another idle wait once the start settles", async () => {
    const { support, set } = stubSupportController("/unlock/form");
    support.startGuide = slowFirstStart(set);
    const view = render(
      <SupportContext.Provider value={support}>
        <Harness enabled busy={false} />
      </SupportContext.Provider>,
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(9_000);
    });
    expect(calls).toBe(1);
    expect(support.view().guideReserved).toBe(true);

    // Busy while the engine loads: the effect that asked is torn down, and
    // the one that replaces it cannot arm while the flight flag is up.
    view.rerender(
      <SupportContext.Provider value={support}>
        <Harness enabled busy />
      </SupportContext.Provider>,
    );
    view.rerender(
      <SupportContext.Provider value={support}>
        <Harness enabled busy={false} />
      </SupportContext.Provider>,
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(9_000);
    });
    expect(calls).toBe(1);

    // The start settles: the still-idle screen gets its wait back.
    await act(async () => {
      finish();
    });
    expect(support.view().guideReserved).toBe(false);
    expect(unlockIdleGuideSuppressedThisSession()).toBe(false);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(8_999);
    });
    expect(calls).toBe(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(calls).toBe(2);
  });

  it("does not arm again when the screen left the unlock route meanwhile", async () => {
    const { support, set } = stubSupportController("/unlock/form");
    support.startGuide = slowFirstStart(set);
    render(
      <SupportContext.Provider value={support}>
        <Harness enabled busy={false} />
      </SupportContext.Provider>,
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(9_000);
    });
    expect(calls).toBe(1);
    act(() => {
      set({ route: "/vault" });
    });
    await act(async () => {
      finish();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(calls).toBe(1);
    expect(unlockIdleGuideSuppressedThisSession()).toBe(false);
  });
});
