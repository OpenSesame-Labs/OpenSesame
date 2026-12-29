import { describe, expect, it, vi } from "vitest";
import { configureHost } from "../../host.js";
import { createTestHost } from "../../test-host.js";
import { webLocksDouble } from "../__tests__/web-locks-double.js";
import { broadcastHub } from "../browser-reset.fixture.js";
import { kvGet } from "../kv.js";
import * as vfs from "../vfs.js";
import {
  announceVaultDestroyed,
  resetVaultDestroyChannelForTest,
} from "./lock-events.js";
import { installTestPasskeys } from "./passkey.test-support.js";
import { newStore, passkeyStore } from "./store-ops.fixture.js";
import {
  deferred,
  installUnlockRacesFixture,
} from "./store-unlock-races.fixture.js";

installUnlockRacesFixture();

it("retains the guest lease until an interrupted physical deletion settles", async () => {
  installTestPasskeys();
  configureHost(createTestHost({ locks: webLocksDouble() }));
  const first = newStore();
  const second = newStore();
  await first.createGuest();
  const tomb = first.activeTomb();
  await first.enrollPasskey();
  const path = "config/credential";
  const write = (value: string) =>
    vfs.writeFile(tomb, path, new TextEncoder().encode(value));
  await write("old");
  const started = deferred();
  const gate = deferred();
  const remove = vfs.vfsSeams.deleteRawGuarded;
  if (!remove) throw new Error("Missing guarded delete");
  vi.spyOn(vfs.vfsSeams, "deleteRawGuarded").mockImplementation(
    async (key, check) => {
      if (key === vfs.tombFileKey(tomb, path)) {
        started.release();
        await gate.promise;
      }
      await remove(key, check);
    },
  );
  const deletion = vfs.deleteFile(tomb, path);
  const interrupted = expect(deletion).rejects.toThrow();
  try {
    await started.promise;
    first.lock();
    second.prepareGuestUnlock(tomb);
    await expect(second.unlockWithPasskey()).rejects.toThrow();
  } finally {
    gate.release();
  }
  await interrupted;
  await vfs.vfsFlush();
  second.prepareGuestUnlock(tomb);
  await second.unlockWithPasskey();
  await write("new");
  expect(new TextDecoder().decode(await vfs.readFile(tomb, path))).toBe("new");
  second.lock();
});

describe("vault destruction fencing", () => {
  async function openTab() {
    resetVaultDestroyChannelForTest();
    configureHost(
      createTestHost({
        locks: webLocksDouble(),
        broadcast: broadcastHub().open,
      }),
    );
    return passkeyStore();
  }

  const nextTurn = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

  it("keeps the header when another open session fences destruction", async () => {
    const open = await openTab();
    const destroyer = newStore();
    await destroyer.unlockWithPasskey();
    const header = vfs.tombFileKey(open.getSnapshot().tomb, vfs.HEADER_PATH);
    expect(kvGet(header)).not.toBeNull();

    await expect(destroyer.destroy()).rejects.toThrow(
      /changed in another tab/i,
    );
    expect(kvGet(header)).not.toBeNull();
    expect(open.isUnlocked()).toBe(true);
    // A failed destroy is not an empty store: the locked header keeps
    // creation refused until the destructive delete actually commits.
    expect(destroyer.getSnapshot().status).toBe("locked");

    open.lock();
    await nextTurn();
    await destroyer.destroy();
    expect(kvGet(header)).toBeNull();
  });

  it("locks an open session when another tab announces the destruction", async () => {
    const open = await openTab();
    const tomb = open.getSnapshot().tomb;
    expect(open.isUnlocked()).toBe(true);
    announceVaultDestroyed(tomb);
    await nextTurn();
    expect(open.isUnlocked()).toBe(false);
  });
});
