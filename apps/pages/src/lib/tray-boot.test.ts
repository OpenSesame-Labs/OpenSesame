/** @vitest-environment jsdom */

import { compositionStore } from "@opensesame/app-core/lib/capabilities/store.js";
import * as connectRoads from "@opensesame/app-core/lib/connect-roads.js";
import * as contributions from "@opensesame/app-core/lib/contributions.js";
import * as persist from "@opensesame/app-core/lib/notice-tray-persist.js";
import {
  clearNotices,
  listNotices,
  setStatusNotice,
} from "@opensesame/app-core/lib/notices.js";
import * as present from "@opensesame/app-core/lib/tutorial-queue-present.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import type { VaultState } from "@opensesame/app-core/lib/vault/store-state.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  MINIMAL_CONFIRM_ID,
  dismissMinimalConfirm,
  showMinimalConfirm,
} from "../screens/setup/minimal-confirm.js";
import { bootTrayNotices } from "./tray-boot.js";
import { FINE_POINTER_QUERY, NARROW_QUERY } from "./use-narrow.js";
import { FakeMediaQueryList } from "./use-narrow.test-support.js";

function changes() {
  const listeners = new Set<() => void>();
  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    emit() {
      expect(listeners.size).toBeGreaterThan(0);
      for (const listener of listeners) listener();
    },
  };
}

let state: VaultState;
let vault: ReturnType<typeof changes>;
beforeEach(() => {
  state = {
    ...vaultStore.getSnapshot(),
    status: "locked",
    guest: false,
    tomb: "personal",
  };
  vault = changes();
  vi.spyOn(vaultStore, "getSnapshot").mockImplementation(() => state);
  vi.spyOn(vaultStore, "subscribe").mockImplementation(vault.subscribe);
});

const notice = (id: string) => listNotices().find((row) => row.id === id);
describe("bootTrayNotices", () => {
  let roads: ReturnType<typeof changes>;
  let contributionsChanged: ReturnType<typeof changes>;
  beforeEach(() => {
    roads = changes();
    contributionsChanged = changes();
    vi.spyOn(connectRoads, "subscribeConnectRoads").mockImplementation(
      roads.subscribe,
    );
    vi.spyOn(contributions, "subscribeContributions").mockImplementation(
      contributionsChanged.subscribe,
    );
    vi.spyOn(compositionStore, "subscribe").mockImplementation(
      changes().subscribe,
    );
  });
  afterEach(() => {
    dismissMinimalConfirm();
    clearNotices();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("keeps a minimal confirm opened while tray history is restoring", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.spyOn(persist, "restoreTrayNoticeHistory").mockReturnValue(gate);
    bootTrayNotices();
    showMinimalConfirm(
      () => {},
      () => {},
    );
    release();
    await gate;
    const kept = notice(MINIMAL_CONFIRM_ID);
    expect(kept).toBeDefined();
    expect(kept?.act?.label).toBe("Use Minimal anyway");
    expect(kept?.alt?.label).toBe("Keep Default");
  });

  it("drops a restored minimal confirm that has no choices", async () => {
    const restore = vi
      .spyOn(persist, "restoreTrayNoticeHistory")
      .mockImplementation(async () => {
        setStatusNotice({
          id: MINIMAL_CONFIRM_ID,
          tone: "warn",
          title: "Minimal",
          body: "Restored without its choices.",
        });
      });
    bootTrayNotices();
    expect(restore).toHaveBeenCalledOnce();
    await restore.mock.results[0]?.value;
    expect(notice(MINIMAL_CONFIRM_ID)).toBeUndefined();
  });

  const queued = "tutorial.queue.vault.lock";
  function queue(id = queued, title = "Lock the vault") {
    setStatusNotice({ id, tone: "info", title, body: "Queued." });
  }

  async function boot() {
    const restore = vi.spyOn(persist, "restoreTrayNoticeHistory");
    const refresh = vi.spyOn(present, "refreshQueuedTutorialTrayNotices");
    const gate = vi.spyOn(present, "installTutorialQueueLibraryOptions");
    const rehydrate = vi.spyOn(present, "rehydrateTutorialQueueNotices");
    bootTrayNotices();
    expect(restore).toHaveBeenCalledOnce();
    await restore.mock.results[0]?.value;
    if (state.status === "unlocked") await vi.dynamicImportSettled();
    refresh.mockClear();
    gate.mockClear();
    return {
      refresh,
      rehydrate,
      expectUpdates(count: number) {
        expect(refresh).toHaveBeenCalledTimes(count);
        expect(gate).toHaveBeenCalledTimes(count);
      },
    };
  }

  async function checkRefreshes(first: () => void, second = first) {
    const { expectUpdates } = await boot();
    expect(notice(queued)).toBeUndefined();
    first();
    expectUpdates(0);
    state.status = "unlocked";
    first();
    await vi.dynamicImportSettled();
    expectUpdates(1);
    second();
    expectUpdates(2);
    state.status = "locked";
    first();
    expectUpdates(2);
  }

  it("refreshes the queue gate and tray notices on unlocked vault snapshots", async () => {
    vi.spyOn(persist, "restoreTrayNoticeHistory").mockResolvedValue(undefined);
    await checkRefreshes(vault.emit);
  });

  it("suppresses queued tutorial rows until the vault is unlocked", async () => {
    queue();
    const { refresh, rehydrate } = await boot();
    expect(notice(queued)).toBeUndefined();
    expect(rehydrate).not.toHaveBeenCalled();
    const review = "tutorial.queue.settings.danger.review";
    queue(review, "Danger");
    contributionsChanged.emit();
    expect(notice(review)).toBeUndefined();
    expect(refresh).not.toHaveBeenCalled();
    state.status = "unlocked";
    vault.emit();
    await vi.dynamicImportSettled();
    expect(refresh).toHaveBeenCalledOnce();
    expect(rehydrate).not.toHaveBeenCalled();
  });

  it("refreshes queued tray rows when device form changes", async () => {
    const narrow = new FakeMediaQueryList(NARROW_QUERY, false);
    const fine = new FakeMediaQueryList(FINE_POINTER_QUERY, false);
    const media = new Map([narrow, fine].map((list) => [list.media, list]));
    for (const list of media.values()) vi.spyOn(list, "addEventListener");
    vi.stubGlobal(
      "matchMedia",
      (query: string) =>
        media.get(query) ?? new FakeMediaQueryList(query, false),
    );
    const fire = (list: FakeMediaQueryList) => {
      expect(list.addEventListener).toHaveBeenCalledWith(
        "change",
        expect.any(Function),
      );
      list.set(false);
    };
    queue();
    await checkRefreshes(
      () => fire(narrow),
      () => fire(fine),
    );
    expect(listNotices().some((n) => n.id.startsWith("tutorial.queue."))).toBe(
      false,
    );
  });

  it("refreshes the queue gate when connector roads change", async () => {
    state.status = "unlocked";
    const { rehydrate, expectUpdates } = await boot();
    expect(rehydrate).toHaveBeenCalled();
    roads.emit();
    expectUpdates(1);
    state.status = "locked";
    roads.emit();
    expectUpdates(1);
    expect(listNotices().some((n) => n.id.startsWith("tutorial.queue."))).toBe(
      false,
    );
  });
});
