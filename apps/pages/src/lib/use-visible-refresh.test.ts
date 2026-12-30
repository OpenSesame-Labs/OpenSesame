/** @vitest-environment jsdom */
import { deferred } from "@opensesame/app-core/lib/__tests__/deferred.js";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useOnline } from "./use-online.js";
import { useVisibleRefresh } from "./use-visible-refresh.js";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function network(event: "online" | "offline") {
  act(() => {
    window.dispatchEvent(new Event(event));
  });
}

function visiblePage() {
  vi.useFakeTimers();
  const state = vi
    .spyOn(document, "visibilityState", "get")
    .mockReturnValue("visible");
  return (next: DocumentVisibilityState) => {
    state.mockReturnValue(next);
    document.dispatchEvent(new Event("visibilitychange"));
  };
}

describe("useOnline", () => {
  it("tracks online/offline events and cleans up on unmount", () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    const add = vi.spyOn(window, "addEventListener");
    const remove = vi.spyOn(window, "removeEventListener");
    const { result, unmount } = renderHook(useOnline);
    expect(result.current).toBe(true);
    network("offline");
    expect(result.current).toBe(false);
    network("online");
    expect(result.current).toBe(true);
    unmount();
    for (const event of ["online", "offline"]) {
      const listener = add.mock.calls.find(([type]) => type === event)?.[1];
      expect(listener).toBeTypeOf("function");
      expect(remove).toHaveBeenCalledWith(event, listener);
    }
    network("offline");
  });
});

it("reads on return and reconnect, never on idle or after unmount", async () => {
  const visibility = visiblePage();
  const read = vi.fn();
  const { unmount } = renderHook(() => useVisibleRefresh(read));
  await vi.advanceTimersByTimeAsync(120_000);
  expect(read).toHaveBeenCalledTimes(1);
  visibility("hidden");
  network("online");
  expect(read).toHaveBeenCalledTimes(1);
  visibility("visible");
  await Promise.resolve();
  network("online");
  expect(read).toHaveBeenCalledTimes(3);
  unmount();
  expect(read.mock.calls[2][0].aborted).toBe(true);
  network("online");
  expect(read).toHaveBeenCalledTimes(3);
});

it("waits for a live read to finish and suspends the fallback while hidden", async () => {
  const visibility = visiblePage();
  const first = deferred();
  const second = deferred();
  const read = vi
    .fn()
    .mockReturnValueOnce(first.promise)
    .mockReturnValueOnce(second.promise);
  renderHook(() => useVisibleRefresh(read, { fallbackMs: 3000 }));
  network("online");
  await vi.advanceTimersByTimeAsync(9000);
  expect(read).toHaveBeenCalledTimes(1);
  first.resolve();
  await vi.advanceTimersByTimeAsync(3000);
  expect(read).toHaveBeenCalledTimes(2);
  second.resolve();
  await Promise.resolve();
  visibility("hidden");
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
  network("offline");
  await vi.advanceTimersByTimeAsync(4999);
  expect(local).toHaveBeenCalledTimes(2);
  expect(remote).not.toHaveBeenCalled();
  online.mockReturnValue(true);
  network("online");
  expect(local).toHaveBeenCalledTimes(2);
  expect(remote).toHaveBeenCalledTimes(1);
});
