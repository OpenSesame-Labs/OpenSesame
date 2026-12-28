/** @vitest-environment jsdom */
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useVisibleRefresh } from "./use-visible-refresh.js";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it("reads on return and reconnect, never on idle or after unmount", async () => {
  vi.useFakeTimers();
  const visibility = vi
    .spyOn(document, "visibilityState", "get")
    .mockReturnValue("visible");
  const read = vi.fn();
  const { unmount } = renderHook(() => useVisibleRefresh(read));
  await vi.advanceTimersByTimeAsync(120_000);
  expect(read).toHaveBeenCalledTimes(1);
  visibility.mockReturnValue("hidden");
  document.dispatchEvent(new Event("visibilitychange"));
  window.dispatchEvent(new Event("online"));
  expect(read).toHaveBeenCalledTimes(1);
  visibility.mockReturnValue("visible");
  document.dispatchEvent(new Event("visibilitychange"));
  await Promise.resolve();
  window.dispatchEvent(new Event("online"));
  expect(read).toHaveBeenCalledTimes(3);
  unmount();
  expect(read.mock.calls[2][0].aborted).toBe(true);
  window.dispatchEvent(new Event("online"));
  expect(read).toHaveBeenCalledTimes(3);
});

it("waits for a live read to finish and suspends the fallback while hidden", async () => {
  vi.useFakeTimers();
  const visibility = vi
    .spyOn(document, "visibilityState", "get")
    .mockReturnValue("visible");
  let finish = () => {};
  const read = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  renderHook(() => useVisibleRefresh(read, { fallbackMs: 3000 }));
  window.dispatchEvent(new Event("online"));
  await vi.advanceTimersByTimeAsync(9000);
  expect(read).toHaveBeenCalledTimes(1);
  finish();
  await vi.advanceTimersByTimeAsync(3000);
  expect(read).toHaveBeenCalledTimes(2);
  finish();
  await Promise.resolve();
  visibility.mockReturnValue("hidden");
  document.dispatchEvent(new Event("visibilitychange"));
  await vi.advanceTimersByTimeAsync(9000);
  expect(read).toHaveBeenCalledTimes(2);
});
