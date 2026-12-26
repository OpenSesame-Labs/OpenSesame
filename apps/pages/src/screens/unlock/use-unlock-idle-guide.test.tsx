/** @vitest-environment jsdom */
import {
  forgetSessionAnswers,
  guidanceSeams,
} from "@opensesame/app-core/lib/guidance.js";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SupportContext } from "../../tutorial/support-context.js";
import { stubSupportController } from "../../tutorial/support-controller.test-support.js";
import {
  clearUnlockIdleGuideSuppressionForTests,
  unlockIdleGuideDelayMs,
  unlockIdleGuideSuppressedThisSession,
  useUnlockIdleGuide,
} from "./use-unlock-idle-guide.js";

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
    const { support } = stubSupportController("/unlock/form");
    let resolveStart = () => {};
    support.startGuide = () =>
      new Promise((resolve) => {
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
