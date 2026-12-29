/** @vitest-environment jsdom */

import * as worker from "@opensesame/app-core/lib/capabilities/worker-controller.js";
import {
  holdReload,
  reloadIsHeld,
  resetDirtyEdits,
} from "@opensesame/app-core/lib/dirty-edit.js";
import {
  type Notice,
  clearNotices,
  listNotices,
  subscribeNotices,
} from "@opensesame/app-core/lib/notices.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import type { VaultState } from "@opensesame/app-core/lib/vault/store-state.js";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";
import {
  UPDATE_READY_LABEL,
  shellPresenceLabel,
  syncShellUpdateNotice,
} from "./shell-update.js";
import { loadPart } from "./stale-asset.js";
import {
  HIDDEN_UPDATE_MS,
  holdUpdateWhileOpen,
  installSessionReload,
} from "./sw-update-guard.js";
import { AFTER_ATTEMPT_MS, withUnlockCeremony } from "./unlock-ceremony-arm.js";

type Read = Pick<VaultState, "status" | "guest"> &
  Partial<Pick<VaultState, "awaitingSecondStep" | "trustedUnlock">>;
let state: Read;
let tell: () => void = () => {};
let stop: () => void = () => {};

beforeEach(() => {
  state = { status: "locked", guest: false };
  // SAFETY: the fixture carries the only VaultState fields the guard reads.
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

/** An attempt to open the vault that fails when told to. */
function refusable(reason = "refused") {
  let refuse = () => {};
  const held = new Promise<void>((_, reject) => {
    refuse = () => reject(new Error(reason));
  });
  return { refuse, attempt: withUnlockCeremony(() => held) };
}

const stale = () => listNotices().find((row) => row.id === "shell:stale-asset");

function staleNotice() {
  return new Promise<Notice>((resolve) => {
    const check = () => {
      const row = stale();
      if (row) {
        unsubscribe();
        resolve(row);
      }
    };
    const unsubscribe = subscribeNotices(check);
    onTestFinished(unsubscribe);
    check();
  });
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

  it("waits while a second step is still to come", () => {
    stop = holdUpdateWhileOpen();
    vaultIs({ status: "locked", guest: false, awaitingSecondStep: true });
    expect(reloadIsHeld()).toBe(true);
    vaultIs({ status: "locked", guest: false, awaitingSecondStep: false });
    expect(reloadIsHeld()).toBe(false);
  });

  it("waits while trusted contacts are asked", () => {
    stop = holdUpdateWhileOpen();
    const trustedUnlock = {
      name: "Family",
      threshold: 1,
      members: [],
      approved: [],
    };
    vaultIs({ status: "locked", guest: false, trustedUnlock });
    expect(reloadIsHeld()).toBe(true);
    vaultIs({ status: "locked", guest: false, trustedUnlock: null });
    expect(reloadIsHeld()).toBe(false);
  });

  it("waits while a vault is being opened, and until a refusal has been read", async () => {
    vi.useFakeTimers();
    const { refuse, attempt } = refusable("wrong password");
    expect(reloadIsHeld()).toBe(true);
    refuse();
    await expect(attempt).rejects.toThrow("wrong password");
    await vi.advanceTimersByTimeAsync(AFTER_ATTEMPT_MS - 1);
    expect(reloadIsHeld()).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(reloadIsHeld()).toBe(false);
  });

  it("leaves nothing waiting once an attempt has opened the vault", async () => {
    await withUnlockCeremony(async () => {});
    expect(reloadIsHeld()).toBe(true);
    await withUnlockCeremony(async () => {
      state = { status: "unlocked", guest: false };
    });
    expect(reloadIsHeld()).toBe(false);
  });

  it("lets go when attempts overlapped and all were refused", async () => {
    vi.useFakeTimers();
    const attempts = [refusable(), refusable()];
    for (const { refuse, attempt } of attempts) {
      refuse();
      await expect(attempt).rejects.toThrow("refused");
    }
    await vi.advanceTimersByTimeAsync(AFTER_ATTEMPT_MS);
    expect(reloadIsHeld()).toBe(false);
  });

  it("says the page is out of date when the unlock's own file is gone", async () => {
    stop = holdReload();
    const gone = "Failed to fetch dynamically imported module: /assets/pin.js";
    await expect(
      withUnlockCeremony(() => Promise.reject(new Error(gone))),
    ).rejects.toThrow("This page is out of date");
    expect((await staleNotice()).retryLabel).toBe("Reload");
    stop();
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
    { guest: false, awaitingSecondStep: false, reloads: 1 },
    { guest: true, awaitingSecondStep: false, reloads: 0 },
    { guest: false, awaitingSecondStep: true, reloads: 0 },
  ])(
    "in a hidden tab reloads $reloads times (guest $guest, code due $awaitingSecondStep)",
    async ({ guest, awaitingSecondStep, reloads }) => {
      vi.useFakeTimers();
      state = {
        status: awaitingSecondStep ? "locked" : "unlocked",
        guest,
        awaitingSecondStep,
      };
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

describe("a part of the page that did not arrive", () => {
  async function missingPart() {
    stop = holdReload();
    const part = vi.fn<() => Promise<string>>(() =>
      Promise.reject(
        new Error("Failed to fetch dynamically imported module: /assets/x.js"),
      ),
    );
    const loaded = loadPart(part);
    const row = await staleNotice();
    expect(row.retryLabel).toBe("Try again");
    return { loaded, part, retry: row.retry };
  }

  it("waits in place while a vault is open, and arrives when asked again", async () => {
    state = { status: "unlocked", guest: true };
    const { loaded, part, retry } = await missingPart();
    part.mockResolvedValue("here");
    retry?.();
    expect(await loaded).toBe("here");
    expect(stale()).toBeUndefined();
  });

  it("tries again by itself when the connection returns", async () => {
    const { loaded, part } = await missingPart();
    part.mockResolvedValue("here");
    window.dispatchEvent(new Event("online"));
    expect(await loaded).toBe("here");
  });

  it("says what loading the page again costs when the file is really gone", async () => {
    state = { status: "unlocked", guest: true };
    const { loaded, part, retry } = await missingPart();
    retry?.();
    const notice = await staleNotice();
    expect(notice.retryLabel).toBe("Reload");
    expect(notice.body).toContain("erases this temporary vault");
    // Finish the waiting import and release its online listener before the next case.
    part.mockResolvedValue("here");
    window.dispatchEvent(new Event("online"));
    expect(await loaded).toBe("here");
  });

  it("passes any other failure on", async () => {
    await expect(
      loadPart(() => Promise.reject(new Error("broken"))),
    ).rejects.toThrow("broken");
  });
});

describe("shell presence", () => {
  it("names offline and a waiting release, and says nothing when neither is true", () => {
    for (const [offline, updateReady, label] of [
      [false, false, null],
      [true, false, "Offline"],
      [false, true, UPDATE_READY_LABEL],
      [true, true, `Offline. ${UPDATE_READY_LABEL}`],
    ] as const)
      expect(shellPresenceLabel({ offline, updateReady })).toBe(label);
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
