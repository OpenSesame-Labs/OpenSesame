/** @vitest-environment jsdom */

import * as worker from "@opensesame/app-core/lib/capabilities/worker-controller.js";
import {
  reloadIsHeld,
  resetDirtyEdits,
} from "@opensesame/app-core/lib/dirty-edit.js";
import { clearNotices, listNotices } from "@opensesame/app-core/lib/notices.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import type { VaultState } from "@opensesame/app-core/lib/vault/store-state.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  UPDATE_READY_LABEL,
  shellPresenceLabel,
  syncShellUpdateNotice,
} from "./shell-update.js";
import {
  HIDDEN_UPDATE_MS,
  holdUpdateWhileOpen,
  installSessionReload,
} from "./sw-update-guard.js";

let state: Pick<VaultState, "status" | "guest">;
let tell: () => void = () => {};
let stop: () => void = () => {};

beforeEach(() => {
  state = { status: "locked", guest: false };
  // SAFETY: the fixture carries `status` and `guest`, the only VaultState fields the guard reads.
  vi.spyOn(vaultStore, "getSnapshot").mockImplementation(
    () => state as VaultState,
  );
  vi.spyOn(vaultStore, "subscribe").mockImplementation((listener) => {
    tell = listener;
    return () => {};
  });
});

afterEach(() => {
  stop();
  stop = () => {};
  vi.useRealTimers();
  vi.restoreAllMocks();
  resetDirtyEdits();
});

function vaultIs(next: typeof state): void {
  state = next;
  tell();
}

describe("an update and an open vault", () => {
  it("waits from the moment a vault opens until it is locked", () => {
    stop = holdUpdateWhileOpen();
    expect(reloadIsHeld()).toBe(false);
    vaultIs({ status: "unlocked", guest: false });
    vaultIs({ status: "unlocked", guest: false });
    expect(reloadIsHeld()).toBe(true);
    vaultIs({ status: "locked", guest: false });
    expect(reloadIsHeld()).toBe(false);
  });

  it("waits for a vault that was open already", () => {
    state = { status: "unlocked", guest: true };
    stop = holdUpdateWhileOpen();
    expect(reloadIsHeld()).toBe(true);
    stop();
    expect(reloadIsHeld()).toBe(false);
  });

  it.each([
    { guest: false, reloads: 1 },
    { guest: true, reloads: 0 },
  ])(
    "in a hidden tab reloads $reloads times when guest is $guest",
    async ({ guest, reloads }) => {
      vi.useFakeTimers();
      state = { status: "unlocked", guest };
      vi.spyOn(worker, "updateIsOwed").mockReturnValue(true);
      const reload = vi
        .spyOn(worker, "forceSessionReload")
        .mockImplementation(() => {});
      vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
      stop = installSessionReload();
      document.dispatchEvent(new Event("visibilitychange"));
      await vi.advanceTimersByTimeAsync(HIDDEN_UPDATE_MS + 1);
      expect(reload).toHaveBeenCalledTimes(reloads);
    },
  );
});

afterEach(clearNotices);

describe("shell presence", () => {
  it("names offline and a waiting release, and says nothing when neither is true", () => {
    expect(shellPresenceLabel({ offline: false, updateReady: false })).toBe(
      null,
    );
    expect(shellPresenceLabel({ offline: true, updateReady: false })).toBe(
      "Offline",
    );
    expect(shellPresenceLabel({ offline: false, updateReady: true })).toBe(
      UPDATE_READY_LABEL,
    );
    expect(shellPresenceLabel({ offline: true, updateReady: true })).toBe(
      `Offline. ${UPDATE_READY_LABEL}`,
    );
    expect(UPDATE_READY_LABEL).toBe(
      "Update ready — installs when you lock the vault",
    );
  });

  it("puts a waiting release in the tray and takes it down when the release is gone", () => {
    syncShellUpdateNotice(true);
    expect(listNotices()).toMatchObject([
      {
        id: "shell:update-ready",
        tone: "info",
        title: "Update ready",
        body: expect.stringContaining("next time you lock the vault"),
      },
    ]);
    syncShellUpdateNotice(true);
    expect(listNotices()).toHaveLength(1);
    syncShellUpdateNotice(false);
    expect(listNotices()).toEqual([]);
  });
});
