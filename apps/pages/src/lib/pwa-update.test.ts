import { subscribeNativeNetwork } from "@opensesame/app-core/lib/network-transport.js";
import { overlapCast } from "@opensesame/os-domain";
import { afterEach, describe, expect, it, vi } from "vitest";
import { installPwaRefresh, pwaRefreshSeams } from "./pwa-refresh.js";
import { checkForAppUpdate, pwaUpdateSeams } from "./pwa-update.js";

afterEach(() => vi.restoreAllMocks());

function worker(
  getRegistration: ServiceWorkerContainer["getRegistration"] = async () =>
    undefined,
): ServiceWorkerContainer {
  // SAFETY: The update probe only calls getRegistration and refresh only checks presence.
  return overlapCast({ getRegistration });
}

function installWorker(container: ServiceWorkerContainer | null) {
  vi.spyOn(pwaUpdateSeams, "serviceWorkerContainer").mockReturnValue(container);
}

describe("checkForAppUpdate", () => {
  it.each([
    ["service workers are unavailable", null],
    ["nothing is registered", worker()],
    [
      "the update probe fails",
      worker(async () => {
        throw new Error("offline");
      }),
    ],
  ] as const)("returns false when %s", async (_, container) => {
    installWorker(container);
    await expect(checkForAppUpdate()).resolves.toBe(false);
  });

  it("asks the registration to update and reports success", async () => {
    const update = vi.fn(async () => {});
    // SAFETY: This registration only needs the update method.
    installWorker(worker(async () => overlapCast({ update })));
    const observe = vi.fn();
    const stop = subscribeNativeNetwork(observe);
    try {
      await expect(
        Promise.all([checkForAppUpdate(), checkForAppUpdate()]),
      ).resolves.toEqual([true, true]);
      expect(observe).toHaveBeenCalledExactlyOnceWith("updateServiceWorker");
    } finally {
      stop();
    }
    expect(update).toHaveBeenCalledOnce();
    await expect(checkForAppUpdate()).resolves.toBe(true);
    expect(update).toHaveBeenCalledTimes(2);
  });
});

describe("installPwaRefresh", () => {
  it("checks on startup and when the document returns to the foreground", () => {
    const page = (visibilityState: DocumentVisibilityState) =>
      Object.assign(new EventTarget(), { visibilityState });
    const document = page("hidden");
    const add = vi.spyOn(document, "addEventListener");
    const remove = vi.spyOn(document, "removeEventListener");
    vi.spyOn(pwaRefreshSeams, "host").mockReturnValue({
      document,
      navigator: { serviceWorker: worker() },
    });
    const check = vi.fn(async () => true);
    const dispose = installPwaRefresh(check);
    expect(check).toHaveBeenCalledTimes(1);
    const notify = () => document.dispatchEvent(new Event("visibilitychange"));
    notify();
    expect(check).toHaveBeenCalledTimes(1);
    document.visibilityState = "visible";
    notify();
    expect(check).toHaveBeenCalledTimes(2);
    expect(add).toHaveBeenCalledExactlyOnceWith(
      "visibilitychange",
      expect.any(Function),
    );
    dispose();
    expect(remove.mock.calls).toEqual(add.mock.calls);
    notify();
    expect(check).toHaveBeenCalledTimes(2);
  });

  it("does nothing when service workers are unavailable", () => {
    vi.spyOn(pwaRefreshSeams, "host").mockReturnValue({});
    const check = vi.fn(async () => true);
    installPwaRefresh(check)();
    expect(check).not.toHaveBeenCalled();
  });
});
