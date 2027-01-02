/**
 * The watcher's rules (ADR 0162), driven through fake ports: what rings, when,
 * for whom, and what it never does.
 */

import { describe, expect, it, vi } from "vitest";
import { READ_RETRY_DELAYS_MS } from "../device-inbox.js";
import { REF_A, REF_B, rig, row } from "./watch-rig.js";

type WatchOptions = Parameters<typeof rig>[0];

async function started(options?: WatchOptions) {
  const r = rig(options);
  await r.settle();
  return r;
}

async function arrivingRequest(options: WatchOptions) {
  const r = await started(options);
  r.state.rows = [row(REF_A)];
  await r.fire("other-tab");
  return r;
}

const waitingRequest = (options?: WatchOptions) =>
  started({ ...options, rows: [row(REF_A)] });

describe("at start", () => {
  it("marks the bell and the tab for what waits, and rings no doorbell", async () => {
    const r = await waitingRequest({ hidden: true });
    expect(r.calls).toContain("inApp:1");
    expect(r.calls).toContain("tab:1");
    expect(r.deliver.system).not.toHaveBeenCalled();
  });

  it("marks nothing when nothing waits", async () => {
    const r = await started();
    expect(r.calls).toEqual(["inApp:null", "tab:0", "close"]);
  });
});

describe("a request that arrives", () => {
  it("rings a system notification once, naming nothing, when the tab is hidden", async () => {
    const r = await arrivingRequest({ hidden: true });
    expect(r.deliver.system).toHaveBeenCalledOnce();
    expect(r.deliver.system).toHaveBeenCalledWith(
      { kind: "local-access", action: "review", ref: REF_A },
      1,
    );
    // The same request again is not a second ring.
    await r.fire("other-tab");
    expect(r.deliver.system).toHaveBeenCalledOnce();
  });

  it("rings for the next one, with how many now wait", async () => {
    const r = await waitingRequest({ hidden: true });
    r.state.rows = [row(REF_B), row(REF_A)];
    await r.fire("other-tab");
    expect(r.calls).toContain(`system:${REF_B}:2`);
  });

  it("does not ring while the person is looking, but still marks the bell", async () => {
    const r = await arrivingRequest({ hidden: false });
    expect(r.deliver.system).not.toHaveBeenCalled();
    expect(r.calls).toContain("inApp:1");
  });

  it("toasts in the page, and never also rings the desktop, while the person is here", async () => {
    const r = await arrivingRequest({ hidden: false });
    expect(r.deliver.toast).toHaveBeenCalledOnce();
    expect(r.deliver.toast).toHaveBeenCalledWith(
      { kind: "local-access", action: "review", ref: REF_A },
      1,
    );
    expect(r.deliver.system).not.toHaveBeenCalled();
  });

  it("rings the desktop once, and no toast, when the person is away and desktop is on", async () => {
    const r = await arrivingRequest({ hidden: true });
    await r.fire("change");
    expect(r.deliver.system).toHaveBeenCalledOnce();
    expect(r.deliver.toast).not.toHaveBeenCalled();
  });

  it("neither rings nor toasts when away and desktop is off: the tray alone", async () => {
    const r = await arrivingRequest({
      hidden: true,
      preference: { version: 1, destinations: ["in_app", "tab_title"] },
    });
    expect(r.deliver.system).not.toHaveBeenCalled();
    expect(r.deliver.toast).not.toHaveBeenCalled();
    expect(r.calls).toContain("inApp:1");
  });

  it("tells the device whether desktop is on, and takes it down with the marks", async () => {
    const on = await started({ hidden: true });
    expect(on.deliver.desktop).toHaveBeenLastCalledWith(true);
    await on.stop();
    expect(on.deliver.desktop).toHaveBeenLastCalledWith(false);

    const off = await started({
      hidden: true,
      environment: { tabTitle: true, system: "default" },
    });
    expect(off.deliver.desktop).toHaveBeenLastCalledWith(false);
  });

  it("does not ring when the browser has not permitted it", async () => {
    for (const system of ["default", "denied", "unsupported"] as const) {
      const r = await arrivingRequest({
        hidden: true,
        environment: { tabTitle: true, system },
      });
      expect(r.deliver.system, system).not.toHaveBeenCalled();
      expect(r.calls, system).toContain("inApp:1");
      await r.stop();
    }
  });

  it("does not ring when the person narrowed the preference to leave it out", async () => {
    const r = await arrivingRequest({
      hidden: true,
      preference: { version: 1, destinations: ["in_app", "tab_title"] },
    });
    expect(r.deliver.system).not.toHaveBeenCalled();
  });

  it("leaves the tab's title alone when the preference leaves it out, and the bell on", async () => {
    const r = await waitingRequest({
      preference: { version: 1, destinations: ["in_app"] },
    });
    expect(r.calls).toContain("inApp:1");
    expect(r.calls).toContain("tab:0");
    expect(r.calls).not.toContain("tab:1");
  });
});

describe("what takes the marks down", () => {
  it("clears them when the last request is decided, and withdraws the doorbell", async () => {
    const r = await waitingRequest({ hidden: true });
    r.calls.length = 0;
    r.state.rows = [];
    await r.fire("change");
    expect(r.calls).toEqual(["inApp:null", "tab:0", "close"]);
  });

  it("withdraws a doorbell once the person is back in front of the page", async () => {
    const r = await arrivingRequest({ hidden: true });
    r.calls.length = 0;
    r.state.hidden = false;
    await r.fire("visible");
    expect(r.calls).toContain("close");
    expect(r.deliver.system).toHaveBeenCalledOnce();
  });

  it("clears every mark when the inbox cannot be read, rather than keep a stale one", async () => {
    const r = await waitingRequest();
    r.calls.length = 0;
    r.state.unreadable = true;
    await r.fire("change");
    expect(r.calls).toEqual(["inApp:null", "tab:0", "close"]);
  });

  it("clears every mark and stops listening when the vault locks", async () => {
    const r = await waitingRequest();
    r.calls.length = 0;
    await r.stop();
    expect(r.calls).toEqual(["inApp:null", "tab:0", "close"]);
    expect(r.subscribed()).toBe(false);
    expect(r.timers.every((timer) => !timer.live)).toBe(true);
  });

  it("reads again when the soonest waiting request lapses", async () => {
    const r = await started({ rows: [row(REF_A, Date.now() + 1000)] });
    const timer = r.timers.at(-1);
    expect(timer?.live).toBe(true);
    expect(timer?.ms).toBeGreaterThan(900);
    r.state.rows = [];
    await r.fireTimer();
    expect(r.calls.at(-3)).toBe("inApp:null");
  });

  it("is already stopped when handed a signal that has aborted", async () => {
    const { done, deliver } = rig({
      aborted: true,
      hidden: true,
      rows: [row(REF_A)],
    });
    await done;
    expect(deliver.system).not.toHaveBeenCalled();
    expect(deliver.inApp).toHaveBeenCalledWith(null);
  });
});

describe("what a failure does not do", () => {
  it("does not ring a request again because one read failed in between", async () => {
    const r = await arrivingRequest({ hidden: true });
    expect(r.deliver.system).toHaveBeenCalledOnce();
    r.state.unreadable = true;
    await r.fire("change");
    r.state.unreadable = false;
    await r.fire("change");
    // Announced once; the marks came down and went up again, the doorbell did not.
    expect(r.deliver.system).toHaveBeenCalledOnce();
    expect(r.calls.at(-2)).toBe("inApp:1");
  });

  it("keeps the last preference it read when the next cannot be read", async () => {
    const r = await started({
      hidden: true,
      preference: { version: 1, destinations: ["in_app"] },
    });
    r.state.preferenceUnreadable = true;
    r.state.rows = [row(REF_A)];
    await r.fire("other-tab");
    // The person turned the doorbell and the tab's mark off; not being able to
    // read that now is not leave to turn them on.
    expect(r.deliver.system).not.toHaveBeenCalled();
    expect(r.calls).toContain("tab:0");
    expect(r.calls).not.toContain("tab:1");
  });

  it("is quiet, bell only, when it has never been able to read the preference", async () => {
    const r = await waitingRequest({
      hidden: true,
      preferenceUnreadable: true,
    });
    await r.fire("other-tab");
    r.state.rows = [row(REF_B), row(REF_A)];
    await r.fire("other-tab");
    expect(r.deliver.system).not.toHaveBeenCalled();
    expect(r.calls).toContain("inApp:2");
    expect(r.calls).not.toContain("tab:2");
  });

  it("goes on watching, and stops cleanly, after a delivery that threw", async () => {
    const r = await started({ hidden: true });
    vi.mocked(r.deliver.inApp).mockImplementationOnce(() => {
      throw new Error("the tray is gone");
    });
    r.state.rows = [row(REF_A)];
    await r.fire("other-tab");
    r.state.rows = [row(REF_B), row(REF_A)];
    await r.fire("other-tab");
    expect(r.calls).toContain("inApp:2");
  });
});

describe("a flood of triggers", () => {
  it("is read as one more read, not as a queue of them", async () => {
    const r = await started();
    const before = r.state.reads;
    r.state.rows = [row(REF_A)];
    for (let each = 0; each < 500; each += 1) r.fire("other-tab");
    await r.settle();
    await r.settle();
    expect(r.state.reads - before).toBeLessThanOrEqual(2);
    expect(r.calls).toContain("inApp:1");
  });
});

describe("what it never does", () => {
  it("carries the contract and no content through any place it rings", async () => {
    const r = await arrivingRequest({ hidden: true });
    const [notice] = vi.mocked(r.deliver.system).mock.calls[0] ?? [];
    expect(Object.keys(notice ?? {}).sort()).toEqual(["action", "kind", "ref"]);
  });
});

describe("a read that fails", () => {
  it("is tried again after a delay that grows, and the marks come back when it works", async () => {
    const r = await waitingRequest({ unreadable: true });
    expect(r.calls).toEqual(["inApp:null", "tab:0", "close"]);
    const delays = [await r.fireTimer(), await r.fireTimer()];
    expect(delays).toEqual(READ_RETRY_DELAYS_MS.slice(0, 2));
    r.state.unreadable = false;
    await r.fireTimer();
    expect(r.calls).toContain("inApp:1");
  });

  it("is tried no more times than there are delays", async () => {
    const r = await started({ unreadable: true });
    for (let attempt = 0; attempt < 20; attempt += 1) {
      if (!r.pending()) break;
      await r.fireTimer();
    }
    // The first read, and one retry per delay: then it waits to be told.
    expect(r.state.reads).toBe(1 + READ_RETRY_DELAYS_MS.length);
    expect(r.pending()).toBeUndefined();
    // Told, it reads again.
    await r.fire("change");
    expect(r.state.reads).toBe(2 + READ_RETRY_DELAYS_MS.length);
  });

  it("starts the count over once a read works", async () => {
    const r = await started({ unreadable: true });
    await r.fireTimer();
    r.state.unreadable = false;
    await r.fireTimer();
    r.state.unreadable = true;
    await r.fire("change");
    // The first delay again, not the third.
    expect(r.pending()?.ms).toBe(READ_RETRY_DELAYS_MS[0]);
  });

  it("is not tried again once the watch has stopped", async () => {
    const r = await started({ unreadable: true });
    await r.stop();
    expect(r.timers.every((timer) => !timer.live)).toBe(true);
  });
});
