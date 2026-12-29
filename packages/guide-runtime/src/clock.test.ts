import { describe, expect, it, onTestFinished, vi } from "vitest";
import { createTestClock, systemGuideClock } from "./clock.js";
import type { GuideClock } from "./ports.js";

function deadline(
  clock: GuideClock,
  ms: number,
  controller = new AbortController(),
) {
  const elapsed = vi.fn();
  void clock.after(ms, controller.signal).then(elapsed);
  return { controller, elapsed };
}

function system() {
  vi.useFakeTimers();
  onTestFinished(() => {
    vi.useRealTimers();
  });
  return systemGuideClock();
}

describe("systemGuideClock", () => {
  it("resolves on the deadline and clears the timer when the wait is abandoned", async () => {
    const clock = system();
    const kept = deadline(clock, 250);
    await vi.advanceTimersByTimeAsync(249);
    expect(kept.elapsed).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(kept.elapsed).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);

    const abandoned = deadline(clock, 250);
    expect(vi.getTimerCount()).toBe(1);
    abandoned.controller.abort();
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(1000);
    expect(abandoned.elapsed).not.toHaveBeenCalled();
  });

  it("never settles for a signal that was already aborted", async () => {
    const controller = new AbortController();
    controller.abort();
    const { elapsed } = deadline(system(), 0, controller);
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(elapsed).not.toHaveBeenCalled();
  });
});

describe("createTestClock", () => {
  it("settles a deadline only once the clock has passed it", async () => {
    const clock = createTestClock();
    const { elapsed } = deadline(clock, 30_000);
    expect(clock.pending()).toBe(1);
    await clock.advance(29_999);
    expect(elapsed).not.toHaveBeenCalled();
    expect(clock.now()).toBe(29_999);
    await clock.advance(1);
    expect(elapsed).toHaveBeenCalledOnce();
    expect(clock.pending()).toBe(0);
  });

  for (const [name, alreadyAborted, delay] of [
    ["disarms a deadline on abort and never settles it", false, 30_000],
    ["never settles for a signal that was already aborted", true, 250],
  ] as const) {
    it(name, async () => {
      const clock = createTestClock();
      const controller = new AbortController();
      if (alreadyAborted) controller.abort();
      const { elapsed } = deadline(clock, delay, controller);
      if (!alreadyAborted) controller.abort();
      expect(clock.pending()).toBe(0);
      await clock.advance(60_000);
      expect(elapsed).not.toHaveBeenCalled();
    });
  }
});
