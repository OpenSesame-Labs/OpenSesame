/** @vitest-environment jsdom */
import {
  forgetSessionAnswers,
  guidanceSeams,
} from "@opensesame/app-core/lib/guidance.js";
import { act, cleanup, render } from "@testing-library/react";
import { flushSync } from "react-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupportController, SupportView } from "../../tutorial/session.js";
import { SupportContext } from "../../tutorial/support-context.js";
import { stubSupportController } from "../../tutorial/support-controller.test-support.js";
import {
  clearUnlockIdleGuideSuppressionForTests,
  unlockIdleGuideDelayMs,
  unlockIdleGuideSuppressedThisSession,
  useUnlockIdleGuide,
} from "./use-unlock-idle-guide.js";

/** A running snapshot, published the way `startGuide` does after it reserves. */
function runningGuide(): NonNullable<SupportView["guide"]> {
  return {
    status: "running",
    goal: "gate.unlock.idle",
    index: 0,
    total: 1,
    runId: 1,
    message: null,
    error: null,
    tour: null,
  };
}

/**
 * Production reserves the slot before the engine loads, then publishes the
 * running snapshot only when the start is still wanted. Deferred tests have
 * to do the same, or the hook never sees the occupancy change that used to
 * cancel the in-flight start.
 */
function deferProductionStart(set: (patch: Partial<SupportView>) => void) {
  let resolveStart: (() => void) | undefined;
  let rejectStart: ((error: Error) => void) | undefined;
  const startGuide: SupportController["startGuide"] = (
    _source,
    _origin,
    stillWanted,
  ) => {
    set({ guideReserved: true });
    return new Promise<void>((resolve, reject) => {
      const release = () => set({ guideReserved: false, guide: null });
      resolveStart = () => {
        if (stillWanted && !stillWanted()) {
          release();
          resolve();
          return;
        }
        set({ guideReserved: true, guide: runningGuide() });
        release();
        resolve();
      };
      rejectStart = (error: Error) => {
        release();
        reject(error);
      };
    });
  };
  return {
    startGuide,
    resolveStart: () => resolveStart?.(),
    rejectStart: (error: Error) => rejectStart?.(error),
  };
}

function Harness({ enabled, busy }: { enabled: boolean; busy: boolean }) {
  useUnlockIdleGuide({ enabled, busy });
  return null;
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

  it("suppresses the session only after the idle guide starts", async () => {
    const { support, set } = stubSupportController("/unlock/form");
    const deferred = deferProductionStart(set);
    support.startGuide = deferred.startGuide;
    render(
      <SupportContext.Provider value={support}>
        <Harness enabled busy={false} />
      </SupportContext.Provider>,
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(9_000);
    });
    expect(support.view().guideReserved).toBe(true);
    expect(unlockIdleGuideSuppressedThisSession()).toBe(false);
    await act(async () => {
      deferred.resolveStart();
    });
    expect(unlockIdleGuideSuppressedThisSession()).toBe(true);
  });

  it("does not suppress the session when starting the idle guide rejects", async () => {
    const { support, set } = stubSupportController("/unlock/form");
    support.startGuide = () => {
      set({ guideReserved: true, guide: runningGuide() });
      return Promise.reject(new Error("engine down"));
    };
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

  it("does not suppress when an interaction meets a rejected start", async () => {
    const { support, set } = stubSupportController("/unlock/form");
    const deferred = deferProductionStart(set);
    support.startGuide = deferred.startGuide;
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
      deferred.rejectStart(new Error("engine down"));
    });
    expect(unlockIdleGuideSuppressedThisSession()).toBe(false);
  });

  it("does not suppress when startGuide rejects after the route changes", async () => {
    const { support, set } = stubSupportController("/unlock/form");
    const deferred = deferProductionStart(set);
    support.startGuide = deferred.startGuide;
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
      deferred.rejectStart(new Error("navigated"));
    });
    expect(unlockIdleGuideSuppressedThisSession()).toBe(false);
  });

  it("arms another idle wait when startGuide rejects on a still-idle screen", async () => {
    const { support, set } = stubSupportController("/unlock/form");
    const deferred = deferProductionStart(set);
    let calls = 0;
    support.startGuide = (...args) => {
      calls += 1;
      if (calls === 1) return deferred.startGuide(...args);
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
    support.startGuide = (...args) => {
      calls += 1;
      return deferred.startGuide(...args);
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
    const deferred = deferProductionStart(set);
    support.startGuide = deferred.startGuide;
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
      deferred.resolveStart();
    });
    expect(unlockIdleGuideSuppressedThisSession()).toBe(false);
  });
});
