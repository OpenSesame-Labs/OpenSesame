/** @vitest-environment jsdom */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { afterActivation } from "./gate-activation.js";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function setup() {
  let ready = false;
  const run = vi.fn();
  const off = vi.fn();
  let notify = () => {};
  const cancel = afterActivation(
    () => ready,
    (callback) => {
      notify = callback;
      return off;
    },
    run,
  );
  return {
    run,
    off,
    cancel,
    change(value: boolean) {
      ready = value;
      notify();
    },
  };
}

it("waits for the current activation pass, then starts offline work once", () => {
  const task = setup();
  task.change(true);
  task.change(false);
  vi.advanceTimersByTime(50);
  expect(task.run).not.toHaveBeenCalled();
  task.change(true);
  vi.advanceTimersByTime(11_000);
  expect(task.run).toHaveBeenCalledTimes(1);
  expect(task.off).toHaveBeenCalledTimes(1);
});

it("bounds the wait but cancels a discarded screen's pending work", () => {
  const timeout = setup();
  const discarded = setup();
  discarded.change(true);
  discarded.cancel();
  vi.advanceTimersByTime(11_000);
  expect(timeout.run).toHaveBeenCalledTimes(1);
  expect(discarded.run).not.toHaveBeenCalled();
});
