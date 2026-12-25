/**
 * @vitest-environment jsdom
 * Rebase merge onto 5aa15d767: occupancy clock + idleGuideBlocked timer re-check.
 */
import {
  forgetSessionAnswers,
  guidanceSeams,
} from "@opensesame/app-core/lib/guidance.js";
import { setSessionTutorialsPaused } from "@opensesame/app-core/lib/tutorial-queue.js";
import { act, cleanup, render } from "@testing-library/react";
import { flushSync } from "react-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SupportContext } from "../../tutorial/support-context.js";
import {
  type StartedGuide,
  stubSupportController,
} from "../../tutorial/support-controller.test-support.js";
import {
  clearUnlockIdleGuideSuppressionForTests,
  suppressUnlockIdleGuideSession,
  unlockIdleGuideDelayMs,
  unlockIdleGuideSuppressedThisSession,
  useUnlockIdleGuide,
} from "./use-unlock-idle-guide.js";

function Harness({ enabled, busy }: { enabled: boolean; busy: boolean }) {
  useUnlockIdleGuide({ enabled, busy });
  return null;
}

function deferProductionStart(
  set: ReturnType<typeof stubSupportController>["set"],
) {
  let fulfill: () => void = () => undefined;
  let rejectStart: (error: Error) => void = () => undefined;
  let stillWanted: (() => boolean) | undefined;
  return {
    startGuide: (
      _source: string,
      _origin: StartedGuide["origin"],
      wanted?: () => boolean,
    ) =>
      new Promise<void>((resolve, reject) => {
        set({ guideReserved: true });
        stillWanted = wanted;
        fulfill = resolve;
        rejectStart = reject;
      }),
    resolveStart: () => {
      // Production asks after the engine loads, not when the slot is reserved.
      // A false answer sets `accepted` and must not look like a successful start.
      if (stillWanted?.() === false) {
        set({ guideReserved: false, guide: null });
        return;
      }
      fulfill();
    },
    rejectStart: (error: Error) => {
      set({ guideReserved: false, guide: null });
      rejectStart(error);
    },
  };
}

describe("useUnlockIdleGuide", () => {
  const original = { ...guidanceSeams };
  let stored: string | null = null;

  beforeEach(() => {
    vi.useFakeTimers();
    stored = null;
    guidanceSeams.read = () => stored;
    guidanceSeams.write = (value) => {
      stored = value;
    };
    forgetSessionAnswers();
    clearUnlockIdleGuideSuppressionForTests();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    setSessionTutorialsPaused(false);
    Object.assign(guidanceSeams, original);
    delete (globalThis as { __UNLOCK_IDLE_GUIDE_MS?: number })
      .__UNLOCK_IDLE_GUIDE_MS;
  });

  it("starts the idle goal after nine seconds", () => {
    const { support, started } = stubSupportController("/unlock/form");
    render(
      <SupportContext.Provider value={support}>
        <Harness enabled busy={false} />
      </SupportContext.Provider>,
    );
    act(() => {
      vi.advanceTimersByTime(9_000);
    });
    expect(started).toHaveLength(1);
    expect(started[0]?.origin).toBe("authored");
    expect(String(started[0]?.source)).toContain("gate.unlock.idle");
  });

  it("uses a shortened delay when the page sets one", () => {
    (globalThis as { __UNLOCK_IDLE_GUIDE_MS?: number }).__UNLOCK_IDLE_GUIDE_MS =
      250;
    expect(unlockIdleGuideDelayMs()).toBe(250);
    const { support, started } = stubSupportController("/unlock/passkey");
    render(
      <SupportContext.Provider value={support}>
        <Harness enabled busy={false} />
      </SupportContext.Provider>,
    );
    act(() => {
      vi.advanceTimersByTime(249);
    });
    expect(started).toHaveLength(0);
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(started).toHaveLength(1);
  });

  it("ignores an idle delay outside the allowed range", () => {
    (globalThis as { __UNLOCK_IDLE_GUIDE_MS?: number }).__UNLOCK_IDLE_GUIDE_MS =
      90_000;
    expect(unlockIdleGuideDelayMs()).toBe(9_000);
  });

  it("does not start while busy", () => {
    const { support, started } = stubSupportController("/unlock/form");
    render(
      <SupportContext.Provider value={support}>
        <Harness enabled busy />
      </SupportContext.Provider>,
    );
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(started).toHaveLength(0);
  });

  it("does not restart the idle clock when the support snapshot updates", () => {
    const { support, started, set } = stubSupportController("/unlock/form");
    render(
      <SupportContext.Provider value={support}>
        <Harness enabled busy={false} />
      </SupportContext.Provider>,
    );
    act(() => {
      vi.advanceTimersByTime(8_000);
    });
    act(() => {
      set({ ready: true, thinking: false });
    });
    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    expect(started).toHaveLength(1);
  });

  it("re-checks the live view when the idle timer fires", () => {
    const { support, started } = stubSupportController("/unlock/form");
    const read = support.view;
    let hide = false;
    let hidden: ReturnType<typeof read> | null = null;
    support.view = () => {
      const current = read();
      if (!hide) return current;
      hidden ??= {
        ...current,
        guide: {
          status: "running",
          goal: "vault.lock",
          index: 1,
          total: 1,
          runId: 1,
          message: "Done.",
          error: null,
          tour: null,
        },
      };
      return hidden;
    };
    render(
      <SupportContext.Provider value={support}>
        <Harness enabled busy={false} />
      </SupportContext.Provider>,
    );
    act(() => {
      vi.advanceTimersByTime(8_000);
    });
    hide = true;
    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    expect(started).toHaveLength(0);
  });

  it("does not start when tutorials are paused before the timer fires", () => {
    const { support, started } = stubSupportController("/unlock/form");
    render(
      <SupportContext.Provider value={support}>
        <Harness enabled busy={false} />
      </SupportContext.Provider>,
    );
    act(() => {
      setSessionTutorialsPaused(true);
      vi.advanceTimersByTime(9_000);
    });
    expect(started).toHaveLength(0);
  });

  it("does not start when the session is suppressed before the timer fires", () => {
    const { support, started } = stubSupportController("/unlock/form");
    render(
      <SupportContext.Provider value={support}>
        <Harness enabled busy={false} />
      </SupportContext.Provider>,
    );
    act(() => {
      suppressUnlockIdleGuideSession();
      vi.advanceTimersByTime(9_000);
    });
    expect(started).toHaveLength(0);
  });

  it("does not start after the route leaves the unlock ceremony", () => {
    const { support, started, set } = stubSupportController("/unlock/form");
    render(
      <SupportContext.Provider value={support}>
        <Harness enabled busy={false} />
      </SupportContext.Provider>,
    );
    act(() => {
      vi.advanceTimersByTime(8_000);
    });
    act(() => {
      set({ route: "/vault" });
    });
    act(() => {
      vi.advanceTimersByTime(2_000);
    });
    expect(started).toHaveLength(0);
  });

  it("does not start when the live route leaves the unlock ceremony", () => {
    const { support, started } = stubSupportController("/unlock/form");
    const read = support.view;
    let current = read();
    support.view = () => current;
    render(
      <SupportContext.Provider value={support}>
        <Harness enabled busy={false} />
      </SupportContext.Provider>,
    );
    act(() => {
      vi.advanceTimersByTime(8_000);
      current = { ...current, route: "/vault/list" };
      vi.advanceTimersByTime(2_000);
    });
    expect(started).toHaveLength(0);
  });

  it("suppresses the session only after the idle guide starts", async () => {
    const { support } = stubSupportController("/unlock/form");
    let resolveStart = () => {};
    support.startGuide = (_source, _origin, stillWanted) =>
      new Promise((resolve) => {
        stillWanted?.();
        resolveStart = resolve;
      });
    render(
      <SupportContext.Provider value={support}>
        <Harness enabled busy={false} />
      </SupportContext.Provider>,
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(9_000);
    });
    expect(unlockIdleGuideSuppressedThisSession()).toBe(false);
    await act(async () => {
      resolveStart();
    });
    expect(unlockIdleGuideSuppressedThisSession()).toBe(true);
  });

  it("guide starts and session suppresses after guideReserved flips", async () => {
    const { support, set, started } = stubSupportController("/unlock/form");
    let stillWanted: (() => boolean) | undefined;
    let resolveStart = () => {};
    support.startGuide = (source, origin, wanted) => {
      started.push({ source, origin });
      stillWanted = wanted;
      // The controller reserves the slot before the engine load settles.
      // That store update must not tear down this attempt.
      flushSync(() => {
        set({ guideReserved: true });
      });
      return new Promise<void>((resolve) => {
        resolveStart = resolve;
      });
    };
    render(
      <SupportContext.Provider value={support}>
        <Harness enabled busy={false} />
      </SupportContext.Provider>,
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(9_000);
    });
    expect(started).toHaveLength(1);
    expect(String(started[0]?.source)).toContain("gate.unlock.idle");
    expect(support.view().guideReserved).toBe(true);
    expect(stillWanted?.()).toBe(true);
    expect(unlockIdleGuideSuppressedThisSession()).toBe(false);
    await act(async () => {
      resolveStart();
    });
    expect(unlockIdleGuideSuppressedThisSession()).toBe(true);
  });

  it("does not suppress the session when starting the idle guide rejects", async () => {
    const { support } = stubSupportController("/unlock/form");
    support.startGuide = () => Promise.reject(new Error("engine down"));
    render(
      <SupportContext.Provider value={support}>
        <Harness enabled busy={false} />
      </SupportContext.Provider>,
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(9_000);
    });
    expect(unlockIdleGuideSuppressedThisSession()).toBe(false);
  });

  it("does not suppress when a reserved start resolves after unmount", async () => {
    const { support, set } = stubSupportController("/unlock/form");
    const deferred = deferProductionStart(set);
    support.startGuide = deferred.startGuide;
    const view = render(
      <SupportContext.Provider value={support}>
        <Harness enabled busy={false} />
      </SupportContext.Provider>,
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(9_000);
    });
    expect(support.view().guideReserved).toBe(true);
    view.unmount();
    await act(async () => {
      deferred.resolveStart();
    });
    expect(unlockIdleGuideSuppressedThisSession()).toBe(false);
  });

  it("cancels a pending idle timer when the effect cleans up", () => {
    const { support, started } = stubSupportController("/unlock/form");
    const view = render(
      <SupportContext.Provider value={support}>
        <Harness enabled busy={false} />
      </SupportContext.Provider>,
    );
    act(() => {
      vi.advanceTimersByTime(8_000);
    });
    view.unmount();
    act(() => {
      vi.advanceTimersByTime(5_000);
    });
    expect(started).toHaveLength(0);
    expect(unlockIdleGuideSuppressedThisSession()).toBe(false);
  });

  it("does not suppress when an interaction meets a rejected start", async () => {
    const { support } = stubSupportController("/unlock/form");
    let rejectStart: (error: Error) => void = () => {};
    support.startGuide = () =>
      new Promise((_, reject) => {
        rejectStart = reject;
      });
    render(
      <SupportContext.Provider value={support}>
        <Harness enabled busy={false} />
      </SupportContext.Provider>,
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(9_000);
    });
    act(() => {
      window.dispatchEvent(new Event("pointerdown"));
    });
    await act(async () => {
      rejectStart(new Error("engine down"));
    });
    expect(unlockIdleGuideSuppressedThisSession()).toBe(false);
  });

  it("does not suppress when startGuide rejects after the route changes", async () => {
    const { support, set } = stubSupportController("/unlock/form");
    let rejectStart: (error: Error) => void = () => {};
    support.startGuide = () =>
      new Promise((_, reject) => {
        rejectStart = reject;
      });
    render(
      <SupportContext.Provider value={support}>
        <Harness enabled busy={false} />
      </SupportContext.Provider>,
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(9_000);
    });
    act(() => {
      set({ route: "/vault" });
    });
    await act(async () => {
      rejectStart(new Error("navigated"));
    });
    expect(unlockIdleGuideSuppressedThisSession()).toBe(false);
  });

  it("arms another idle wait when startGuide rejects on a still-idle screen", async () => {
    const { support, set } = stubSupportController("/unlock/form");
    const deferred = deferProductionStart(set);
    let calls = 0;
    support.startGuide = (source, origin, stillWanted) => {
      calls += 1;
      if (calls === 1) return deferred.startGuide(source, origin, stillWanted);
      return new Promise<void>(() => undefined);
    };
    render(
      <SupportContext.Provider value={support}>
        <Harness enabled busy={false} />
      </SupportContext.Provider>,
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(9_000);
    });
    expect(calls).toBe(1);
    expect(support.view().guideReserved).toBe(true);
    await act(async () => {
      deferred.rejectStart(new Error("engine down"));
    });
    expect(unlockIdleGuideSuppressedThisSession()).toBe(false);
    expect(support.view().guideReserved).toBe(false);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(8_999);
    });
    expect(calls).toBe(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(calls).toBe(2);
    expect(unlockIdleGuideSuppressedThisSession()).toBe(false);
  });

  it("arms another idle wait when startGuide throws before the promise", async () => {
    const { support, set } = stubSupportController("/unlock/form");
    let calls = 0;
    support.startGuide = () => {
      calls += 1;
      if (calls === 1) {
        set({ guideReserved: true });
        set({ guideReserved: false, guide: null });
        throw new Error("engine down");
      }
      return new Promise<void>(() => undefined);
    };
    render(
      <SupportContext.Provider value={support}>
        <Harness enabled busy={false} />
      </SupportContext.Provider>,
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(9_000);
    });
    expect(calls).toBe(1);
    expect(unlockIdleGuideSuppressedThisSession()).toBe(false);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(9_000);
    });
    expect(calls).toBe(2);
  });

  it("arms another idle wait when stillWanted declines after the slot is reserved", async () => {
    const { support, set } = stubSupportController("/unlock/form");
    let calls = 0;
    let finish: (() => void) | undefined;
    support.startGuide = (_source, _origin, stillWanted) => {
      calls += 1;
      if (calls > 1) return new Promise<void>(() => undefined);
      set({ guideReserved: true });
      return new Promise<void>((resolve) => {
        finish = () => {
          // The occupancy effect runs while the flight flag is still set,
          // so clearing the reservation here cannot arm the next wait.
          flushSync(() => {
            set({ open: true });
          });
          expect(stillWanted?.()).toBe(false);
          flushSync(() => {
            set({ open: false, guideReserved: false, guide: null });
          });
          resolve();
        };
      });
    };
    render(
      <SupportContext.Provider value={support}>
        <Harness enabled busy={false} />
      </SupportContext.Provider>,
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(9_000);
    });
    expect(calls).toBe(1);
    expect(support.view().guideReserved).toBe(true);
    await act(async () => {
      finish?.();
    });
    expect(unlockIdleGuideSuppressedThisSession()).toBe(false);
    expect(support.view().open).toBe(false);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(8_999);
    });
    expect(calls).toBe(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(calls).toBe(2);
    expect(unlockIdleGuideSuppressedThisSession()).toBe(false);
  });

  it("does not arm another idle wait after the session is suppressed", async () => {
    const { support, set } = stubSupportController("/unlock/form");
    const deferred = deferProductionStart(set);
    let calls = 0;
    support.startGuide = (source, origin, stillWanted) => {
      calls += 1;
      return deferred.startGuide(source, origin, stillWanted);
    };
    render(
      <SupportContext.Provider value={support}>
        <Harness enabled busy={false} />
      </SupportContext.Provider>,
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(9_000);
    });
    await act(async () => {
      deferred.resolveStart();
    });
    expect(unlockIdleGuideSuppressedThisSession()).toBe(true);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(9_000);
    });
    expect(calls).toBe(1);
  });

  it("does not suppress when startGuide fulfills after the route changes", async () => {
    const { support, set } = stubSupportController("/unlock/form");
    let resolveStart = () => {};
    support.startGuide = () =>
      new Promise<void>((resolve) => {
        resolveStart = resolve;
      });
    render(
      <SupportContext.Provider value={support}>
        <Harness enabled busy={false} />
      </SupportContext.Provider>,
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(9_000);
    });
    act(() => {
      set({ route: "/vault" });
    });
    await act(async () => {
      resolveStart();
    });
    expect(unlockIdleGuideSuppressedThisSession()).toBe(false);
  });
});
