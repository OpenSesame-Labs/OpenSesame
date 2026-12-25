/** @vitest-environment jsdom */
import {
  forgetSessionAnswers,
  guidanceSeams,
} from "@opensesame/app-core/lib/guidance.js";
import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SupportContext } from "../../tutorial/support-context.js";
import { stubSupportController } from "../../tutorial/support-controller.test-support.js";
import {
  clearUnlockIdleGuideSuppressionForTests,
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
    vi.useRealTimers();
    Object.assign(guidanceSeams, original);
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
});
