/** @vitest-environment jsdom */
import { OpenFeature } from "@openfeature/web-sdk";
import {
  approvedPlan,
  readySnapshot,
  storeDouble,
} from "@opensesame/app-core/lib/capabilities/__tests__/plan-fixtures.js";
import { installCompositionProvider } from "@opensesame/app-core/lib/capabilities/openfeature.js";
import { compositionStore } from "@opensesame/app-core/lib/capabilities/store.js";
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useCapabilityFlag } from "./capabilities.js";
import { useGateActivation } from "./gate-activation.js";

const CONNECTORS = "connectors.external";

describe("useCapabilityFlag (S17)", () => {
  afterEach(async () => {
    await OpenFeature.clearProviders();
  });

  it("follows the store through the provider's events", async () => {
    const store = storeDouble(readySnapshot(approvedPlan([]), 1));
    await installCompositionProvider({ snapshotSource: store });
    const { result, unmount } = renderHook(() => useCapabilityFlag(CONNECTORS));
    expect(result.current).toBe(false);
    act(() => {
      store.set(readySnapshot(approvedPlan([CONNECTORS]), 2));
    });
    expect(result.current).toBe(true);
    act(() => {
      store.set(readySnapshot(approvedPlan([]), 3));
    });
    expect(result.current).toBe(false);
    unmount();
  });
});

it.each(["unlock", "support", "setup"])(
  "starts the coordinator once on %s and preserves revocation on relock",
  (action) => {
    const stop = vi.fn();
    const activatePlan = vi.fn(() => stop);
    const { result, rerender, unmount } = renderHook(
      (required: boolean) => useGateActivation(required, activatePlan),
      { initialProps: false },
    );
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
  const locked = () =>
    renderHook(() => useGateActivation(false, activatePlan)).unmount();
  try {
    seen.mockReturnValue({ ...resting, plan: approvedPlan([CONNECTORS]) });
    locked();
    expect(activatePlan).not.toHaveBeenCalled();
    const plan = approvedPlan([]);
    const approvedCapabilities = [
      ...plan.approvedCapabilities,
      "agents.webmcp" as const,
    ];
    seen.mockReturnValue({
      ...resting,
      plan: { ...plan, approvedCapabilities },
    });
    locked();
    expect(activatePlan).toHaveBeenCalledOnce();
  } finally {
    seen.mockRestore();
  }
});
