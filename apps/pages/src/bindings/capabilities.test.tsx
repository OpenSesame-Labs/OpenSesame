/** @vitest-environment jsdom */
import { OpenFeature } from "@openfeature/web-sdk";
import {
  approvedPlan,
  readySnapshot,
  storeDouble,
} from "@opensesame/app-core/lib/capabilities/__tests__/plan-fixtures.js";
import { installCompositionProvider } from "@opensesame/app-core/lib/capabilities/openfeature.js";
import { compositionStore } from "@opensesame/app-core/lib/capabilities/store.js";
import {
  registerContributionForTest,
  resetContributionsForTest,
} from "@opensesame/app-core/lib/contributions.js";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { useCapabilityFlag } from "./capabilities.js";
import { useContributions } from "./contributions.js";
import { afterActivation, useGateActivation } from "./gate-activation.js";

const CONNECTORS = "connectors.external";

function mountGate(activatePlan: () => () => void) {
  return renderHook(
    (required: boolean) => useGateActivation(required, activatePlan),
    { initialProps: false },
  );
}

describe("useCapabilityFlag (S17)", () => {
  afterEach(() => OpenFeature.clearProviders());

  it("follows the store through the provider's events", async () => {
    const store = storeDouble(readySnapshot(approvedPlan([]), 1));
    await installCompositionProvider({ snapshotSource: store });
    const { result, unmount } = renderHook(() => useCapabilityFlag(CONNECTORS));
    expect(result.current).toBe(false);
    for (const [index, enabled] of [true, false].entries()) {
      const plan = approvedPlan(enabled ? [CONNECTORS] : []);
      act(() => store.set(readySnapshot(plan, index + 2)));
      expect(result.current).toBe(enabled);
    }
    unmount();
  });
});

it.each(["unlock", "support", "setup"])(
  "starts the coordinator once on %s and preserves revocation on relock",
  (action) => {
    const stop = vi.fn();
    const activatePlan = vi.fn(() => stop);
    const { result, rerender, unmount } = mountGate(activatePlan);
    expect(activatePlan).not.toHaveBeenCalled();
    if (action === "support") act(() => result.current.openSupport(true));
    else if (action === "setup") act(() => result.current.request(true));
    else rerender(true);
    expect(activatePlan).toHaveBeenCalledTimes(1);
    act(() => result.current.openSupport(false));
    rerender(true);
    rerender(false);
    expect(activatePlan).toHaveBeenCalledTimes(1);
    expect(stop).not.toHaveBeenCalled();
    unmount();
    expect(stop).toHaveBeenCalledOnce();
  },
);

it("starts on the lock screen only for a device that lets browser agents in", () => {
  const resting = compositionStore.getSnapshot();
  const seen = vi.spyOn(compositionStore, "getSnapshot");
  const activatePlan = vi.fn(() => () => {});
  onTestFinished(() => {
    seen.mockRestore();
  });
  function locked(plan: ReturnType<typeof approvedPlan>) {
    seen.mockReturnValue({ ...resting, plan });
    mountGate(activatePlan).unmount();
  }
  locked(approvedPlan([CONNECTORS]));
  expect(activatePlan).not.toHaveBeenCalled();
  const plan = approvedPlan([]);
  locked({
    ...plan,
    approvedCapabilities: [...plan.approvedCapabilities, "agents.webmcp"],
  });
  expect(activatePlan).toHaveBeenCalledOnce();
});

function activationTask() {
  let ready = false;
  let notify = () => {};
  const run = vi.fn();
  const off = vi.fn();
  function subscribe(listener: () => void) {
    notify = listener;
    return off;
  }
  const cancel = afterActivation(() => ready, subscribe, run);
  function change(value: boolean) {
    ready = value;
    notify();
  }
  return { run, off, cancel, change };
}

it("waits for the current activation pass, then starts offline work once", () => {
  fakeClock();
  const task = activationTask();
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
  fakeClock();
  const timeout = activationTask();
  const discarded = activationTask();
  discarded.change(true);
  discarded.cancel();
  vi.advanceTimersByTime(11_000);
  expect(timeout.run).toHaveBeenCalledTimes(1);
  expect(discarded.run).not.toHaveBeenCalled();
});

function fakeClock() {
  vi.useFakeTimers();
  onTestFinished(() => {
    vi.useRealTimers();
  });
}

describe("useContributions", () => {
  afterEach(() => {
    cleanup();
    resetContributionsForTest();
  });

  it("keeps its array while another kind registers", () => {
    function addEffect(id: string) {
      const effect = { id, run: async () => undefined };
      act(() => {
        registerContributionForTest("unlock-effect", effect);
      });
    }
    addEffect("sweep");
    const { result } = renderHook(() => useContributions("unlock-effect"));
    const first = result.current;
    expect(first.map((effect) => effect.id)).toEqual(["sweep"]);
    // An unlock effect keyed on this array would otherwise poll again.
    act(() => {
      registerContributionForTest("command-path", { path: "/x", label: "X" });
    });
    expect(result.current).toBe(first);
    addEffect("seal");
    expect(result.current).not.toBe(first);
    expect(result.current).toHaveLength(2);
  });
});
