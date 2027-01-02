/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { isOnline, subscribeConnectivity } from "./connectivity.js";
import {
  DEGRADED_MS,
  HEALTHY_MS,
  STRIKES_TO_FAIL,
  checkNow,
  connectivitySnapshot,
  connectivityMonitorDependencies as deps,
  resetConnectivityMonitorForTests,
  subscribeConnectivityMonitor,
} from "./connectivity-monitor.js";

const network = (event: "online" | "offline") =>
  window.dispatchEvent(new Event(event));

describe("connectivity", () => {
  it("reports the navigator online state", () => {
    vi.stubGlobal("navigator", { onLine: true });
    expect(isOnline()).toBe(true);
    vi.stubGlobal("navigator", { onLine: false });
    expect(isOnline()).toBe(false);
  });

  it("treats a missing navigator as online", () => {
    vi.stubGlobal("navigator", undefined);
    expect(isOnline()).toBe(true);
  });

  it("notifies subscribers on online/offline and stops after unsubscribe", () => {
    const seen: boolean[] = [];
    const unsubscribe = subscribeConnectivity((online) => seen.push(online));
    network("offline");
    network("online");
    expect(seen).toEqual([false, true]);
    unsubscribe();
    network("offline");
    expect(seen).toEqual([false, true]);
  });
});

const up = { health: "reachable", failure: null } as const;
const down = { health: "unreachable", failure: "unreachable" } as const;
type Result = typeof up | typeof down;
const settingsListeners = new Set<() => void>();
const probe = vi.fn<typeof deps.probeIdentityDetailed>();
const checks = () => probe.mock.calls.length;
const gap = () => (connectivitySnapshot().nextCheckAt ?? 0) - Date.now();

// Let in-flight probes settle without advancing fake timers.
async function settle() {
  for (let i = 0; i < 6; i += 1) await Promise.resolve();
}

async function checksDuring(ms: number) {
  const before = checks();
  await vi.advanceTimersByTimeAsync(ms);
  return checks() - before;
}

async function sweep(result: Result) {
  probe.mockResolvedValue(result);
  checkNow();
  await settle();
}

const stops: (() => void)[] = [];
function unsubscribeAll() {
  for (const stop of stops.splice(0)) stop();
}

async function watch(initial: Result = up, count = 1) {
  probe.mockResolvedValue(initial);
  for (let i = 0; i < count; i++)
    stops.push(subscribeConnectivityMonitor(() => {}));
  await settle();
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(deps, "identityBase").mockReturnValue("http://127.0.0.1:18788");
  vi.spyOn(deps, "probeIdentityDetailed").mockImplementation(probe);
  vi.spyOn(deps, "subscribeSettings").mockImplementation((listener) => {
    settingsListeners.add(listener);
    return () => settingsListeners.delete(listener);
  });
  resetConnectivityMonitorForTests();
});

afterEach(() => {
  unsubscribeAll();
  vi.unstubAllGlobals();
  resetConnectivityMonitorForTests();
  vi.restoreAllMocks();
  vi.useRealTimers();
  settingsListeners.clear();
  probe.mockClear();
});

describe("subscription", () => {
  it("probes nothing until something is watching", async () => {
    await settle();
    expect(checks()).toBe(0);
    await watch();
    expect(checks()).toBe(1);
  });

  it("probes once per sweep however many components are watching", async () => {
    await watch(up, 6);
    expect(checks()).toBe(1);
  });

  it("stops scheduling once the last watcher goes away", async () => {
    await watch();
    unsubscribeAll();
    expect(connectivitySnapshot().nextCheckAt).toBeNull();
    expect(await checksDuring(HEALTHY_MS * 3)).toBe(0);
  });
});

describe("cadence", () => {
  it("checks rarely while everything is green", async () => {
    await watch();
    expect(checks()).toBe(1);
    await vi.advanceTimersByTimeAsync(HEALTHY_MS * 0.5);
    expect(checks()).toBe(1);
    // Past it (plus the jitter ceiling): a second sweep has run.
    await vi.advanceTimersByTimeAsync(HEALTHY_MS * 0.7);
    expect(checks()).toBe(2);
  });

  it("tightens the moment something is not green", async () => {
    await watch(down);
    expect(await checksDuring(DEGRADED_MS * 1.3)).toBeGreaterThan(0);
  });

  it("schedules the confirming probe at the tight cadence, not the relaxed one", async () => {
    await watch();
    const healthyGap = gap();
    expect(healthyGap).toBeGreaterThan(DEGRADED_MS * 3);
    expect(healthyGap).toBeGreaterThanOrEqual(HEALTHY_MS * 0.85);
    expect(healthyGap).toBeLessThanOrEqual(HEALTHY_MS * 1.15);
    // Tighten on the first strike, before hysteresis changes the glyph.
    await sweep(down);
    expect(connectivitySnapshot().identity.health).toBe("reachable");
    expect(gap()).toBeLessThan(DEGRADED_MS * 2);
    await vi.advanceTimersByTimeAsync(DEGRADED_MS * 1.3);
    expect(connectivitySnapshot().identity.health).toBe("unreachable");
  });

  it("backs off while it stays broken, and resets on recovery", async () => {
    await watch(down);
    // A fixed five-second cadence would exhaust this budget.
    await vi.advanceTimersByTimeAsync(60_000);
    expect(checks()).toBeLessThan(12);
    await sweep(up);
    expect(await checksDuring(HEALTHY_MS * 1.5)).toBeLessThanOrEqual(2);
  });
});

describe("hysteresis", () => {
  async function sequence(
    initial: Result,
    ...steps: [probe: Result, displayed: Result][]
  ) {
    await watch(initial);
    expect(connectivitySnapshot().identity.health).toBe(initial.health);
    for (const [result, expected] of steps) {
      await sweep(result);
      expect(connectivitySnapshot().identity.health).toBe(expected.health);
    }
  }

  it("does not go amber on a single blip", async () => {
    await sequence(up, [down, up], [down, down]);
    expect(STRIKES_TO_FAIL).toBe(2);
  });
  it("reports the very first failure immediately, having nothing to protect", () =>
    sequence(down));
  it("restores green on the first success — good news is never damped", () =>
    sequence(down, [up, up]));
});

describe("offline", () => {
  async function goOffline(initial: Result = up) {
    await watch(initial);
    const before = checks();
    network("offline");
    await settle();
    expect(connectivitySnapshot().offline).toBe(true);
    expect(connectivitySnapshot().identity.failure).toBe("offline");
    return before;
  }

  it("parks probing and says offline rather than blaming an endpoint", async () => {
    const before = await goOffline();
    expect(connectivitySnapshot().nextCheckAt).toBeNull();
    await vi.advanceTimersByTimeAsync(HEALTHY_MS * 3);
    expect(checks()).toBe(before);
  });

  it("drops the offline stamp when the radio comes back", async () => {
    await goOffline(down);
    // Check before the sweep answers, while the glyph is still amber.
    network("online");
    expect(connectivitySnapshot().offline).toBe(false);
    expect(connectivitySnapshot().identity.failure).not.toBe("offline");
    // Dropping the last subscriber mid-probe must leave the timer parked.
    unsubscribeAll();
    await settle();
    expect(connectivitySnapshot().nextCheckAt).toBeNull();
  });

  it("checks immediately when the network comes back", async () => {
    await goOffline();
    const before = checks();
    network("online");
    await settle();
    expect(connectivitySnapshot().offline).toBe(false);
    expect(checks()).toBeGreaterThan(before);
  });
});

describe("settings", () => {
  it("re-checks when a base URL moves, because the old verdict is meaningless", async () => {
    await watch();
    const before = checks();
    for (const listener of settingsListeners) listener();
    await settle();
    expect(checks()).toBeGreaterThan(before);
  });
});
