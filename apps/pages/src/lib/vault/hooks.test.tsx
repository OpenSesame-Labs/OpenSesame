/** @vitest-environment jsdom */
import * as documentLifecycle from "@opensesame/app-core/lib/document-lifecycle.js";
import { identitySeams } from "@opensesame/app-core/lib/identity.js";
import { queueSeams } from "@opensesame/app-core/lib/queue.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  useSessionGuards,
  useTheme,
  useVault,
  useVaultStore,
} from "./hooks.js";

const endSession = vi.fn();
const clearStagedClaimTokens = vi.fn();
beforeEach(() => {
  vi.useRealTimers();
  const identity = { ...identitySeams };
  const queue = { ...queueSeams };
  const prefs = vaultStore.getSnapshot().prefs;
  Object.assign(identitySeams, {
    endSession,
    clearStagedClaimTokens,
    hostFetch: vi.fn(),
    ensureHostSession: vi.fn().mockResolvedValue(undefined),
    hostLocalSessionEligible: () => false,
  });
  Object.assign(queueSeams, { clearStagedClaimTokens });
  return () => {
    Object.assign(identitySeams, identity);
    Object.assign(queueSeams, queue);
    if (vaultStore.getSnapshot().prefs !== prefs) vaultStore.setPrefs(prefs);
  };
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe("useVault / useVaultStore", () => {
  it("exposes the store snapshot and re-renders on change", () => {
    const { result } = renderHook(useVault);
    expect(result.current.status).toBe(vaultStore.getSnapshot().status);
    act(() => vaultStore.setPrefs({ theme: "dark" }));
    expect(vaultStore.getSnapshot().prefs.theme).toBe("dark");
    expect(result.current.prefs.theme).toBe("dark");
    act(() => vaultStore.setPrefs({ theme: "system" }));
  });

  it("hands back the singleton store", () => {
    expect(renderHook(useVaultStore).result.current).toBe(vaultStore);
  });
});

const guard = () => renderHook(useSessionGuards);
const lockVault = () => act(() => vaultStore.lock());

function unlocked(lockOnHide = vaultStore.getSnapshot().prefs.lockOnHide) {
  const snapshot = vaultStore.getSnapshot();
  vi.spyOn(vaultStore, "getSnapshot").mockReturnValue({
    ...snapshot,
    status: "unlocked",
    prefs: { ...snapshot.prefs, lockOnHide },
  });
  guard();
}
function visibility(state: DocumentVisibilityState) {
  vi.spyOn(document, "visibilityState", "get").mockReturnValue(state);
  act(() => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
}

describe("useSessionGuards", () => {
  it("wipes the clipboard and staged claims on lock", () => {
    guard();
    lockVault();
    expect(clearStagedClaimTokens).toHaveBeenCalled();
    expect(endSession).not.toHaveBeenCalled();
  });

  it("also ends the identity session when the operator opted in", () => {
    act(() => vaultStore.setPrefs({ signOutOnLock: true }));
    guard();
    lockVault();
    expect(endSession).toHaveBeenCalled();
    act(() => vaultStore.setPrefs({ signOutOnLock: false }));
  });

  it("stops listening once unmounted", () => {
    guard().unmount();
    clearStagedClaimTokens.mockClear();
    lockVault();
    expect(clearStagedClaimTokens).not.toHaveBeenCalled();
  });

  function monitorActivity() {
    const touch = vi.spyOn(vaultStore, "touch").mockImplementation(() => {});
    unlocked();
    return touch;
  }

  it("counts activity events while unlocked", () => {
    const touch = monitorActivity();
    act(() => {
      window.dispatchEvent(new Event("keydown"));
    });
    expect(touch).toHaveBeenCalled();
    touch.mockClear();
    visibility("visible");
    expect(touch).toHaveBeenCalled();
  });

  it("throttles pointermove so a sweeping mouse is not a busy loop", () => {
    vi.useFakeTimers();
    const touch = monitorActivity();
    act(() => {
      window.dispatchEvent(new Event("pointermove"));
      window.dispatchEvent(new Event("pointermove"));
    });
    expect(touch).toHaveBeenCalledTimes(1);
    act(() => {
      vi.advanceTimersByTime(15_000);
      window.dispatchEvent(new Event("pointermove"));
    });
    expect(touch).toHaveBeenCalledTimes(2);
  });
});

describe("useSessionGuards lock on hide", () => {
  function hide(lockOnHide: boolean) {
    const lock = vi.spyOn(vaultStore, "lock").mockImplementation(() => {});
    unlocked(lockOnHide);
    visibility("hidden");
    return lock;
  }
  it.each([
    ["does not lock when a script dispatches visibilitychange", true],
    ["does not lock on hide when the operator left lock-on-hide off", false],
  ] as const)("%s", (_name, lockOnHide) => {
    expect(hide(lockOnHide)).not.toHaveBeenCalled();
  });
  it("locks when the hide decision retires, and a visible return does not", () => {
    const decide = vi
      .spyOn(documentLifecycle, "trustedHideRetires")
      .mockReturnValueOnce(true)
      .mockReturnValueOnce(false);
    const lock = hide(true);
    expect(decide).toHaveBeenCalledWith({
      trusted: false,
      hidden: true,
      lockOnHide: true,
      unlocked: true,
    });
    expect(lock).toHaveBeenCalledTimes(1);
    lock.mockClear();
    visibility("visible");
    expect(lock).not.toHaveBeenCalled();
  });
});

describe("useTheme", () => {
  it("applies the theme attribute and removes it for system", async () => {
    const { setTheme } = await import("../theme.js");
    const { rerender } = renderHook(useTheme);
    const root = document.documentElement;
    act(() => setTheme("dark"));
    expect(root.getAttribute("data-theme")).toBe("dark");
    act(() => setTheme("light"));
    rerender();
    expect(root.getAttribute("data-theme")).toBe("light");
    act(() => setTheme("system"));
    rerender();
    expect(root.hasAttribute("data-theme")).toBe(false);
  });
});
