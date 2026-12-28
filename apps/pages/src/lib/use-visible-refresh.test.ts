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

it("keeps local refreshes active offline while remote reads wait for reconnect", async () => {
  vi.useFakeTimers();
  const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  const local = vi.fn();
  const remote = vi.fn();
  renderHook(() =>
    useVisibleRefresh(local, { fallbackMs: 5000, allowOffline: true }),
  );
  renderHook(() => useVisibleRefresh(remote, { fallbackMs: 5000 }));
  expect(local).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  window.dispatchEvent(new Event("offline"));
  await vi.advanceTimersByTimeAsync(4999);
  expect(local).toHaveBeenCalledTimes(2);
  expect(remote).not.toHaveBeenCalled();
  online.mockReturnValue(true);
  window.dispatchEvent(new Event("online"));
  expect(local).toHaveBeenCalledTimes(2);
  expect(remote).toHaveBeenCalledTimes(1);
});
