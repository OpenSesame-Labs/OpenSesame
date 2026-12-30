import { createItem } from "@opensesame/vault-core";
import { beforeEach, expect, it, vi } from "vitest";
import * as kv from "../kv.js";
import { kvGet, kvSeams } from "../kv.js";
import {
  HEADER_PATH,
  TOMBS_REGISTRY_KEY,
  listTombs,
  tombFileKey,
  vfsSeams,
} from "../vfs.js";
import { installTestPasskeys } from "./passkey.test-support.js";
import { newStore } from "./store-ops.fixture.js";
import {
  deferred,
  installUnlockRacesFixture,
} from "./store-unlock-races.fixture.js";

installUnlockRacesFixture();

beforeEach(() => {
  installTestPasskeys();
});
async function guest() {
  const store = newStore();
  await store.createGuest();
  const tomb = store.activeTomb();
  async function reopen() {
    store.prepareGuestUnlock(tomb);
    await store.unlockWithPasskey();
    return store.getSnapshot().items.map((item) => item.name);
  }
  return { store, tomb, reopen };
}
function pauseHeader(
  tomb: Awaited<ReturnType<typeof guest>>["tomb"],
  phase: "before" | "after",
) {
  const started = deferred();
  const gate = deferred();
  const actual = kvSeams.kvSetDurable;
  vi.spyOn(kvSeams, "kvSetDurable").mockImplementation(
    async (key, value, check) => {
      const write = () => actual(key, value, check);
      if (key !== tombFileKey(tomb, HEADER_PATH)) return write();
      if (phase === "after") await write();
      started.release();
      await gate.promise;
      if (phase === "before") await write();
    },
  );
  return { started, gate };
}
async function ambiguousGuest(name: string, failure: "once" | "until-lock") {
  const { store, tomb, reopen } = await guest();
  await store.saveItem(createItem("note", name));
  const header = tombFileKey(tomb, HEADER_PATH);
  const set = kvSeams.kvSetDurable;
  const refresh = kv.kvRefresh;
  let uncertain = false;
  let failed = false;
  vi.spyOn(kv, "kvRefresh").mockImplementation(async (key, limit, check) => {
    if (uncertain && key === header) throw new Error("storage unavailable");
    return refresh(key, limit, check);
  });
  vi.spyOn(kvSeams, "kvSetDurable").mockImplementation(
    async (key, value, check) => {
      await set(key, value, check);
      if (key === header && (!failed || failure === "until-lock")) {
        failed = true;
        uncertain = true;
        throw new Error("storage returned an ambiguous result");
      }
    },
  );
  await expect(store.enrollPasskey()).rejects.toThrow("ambiguous");

  return {
    store,
    reopen,
    recover() {
      uncertain = false;
    },
  };
}

it("does not publish or retain a half-protected guest after lock interrupts header publication", async () => {
  const { store, tomb } = await guest();
  const { started, gate } = pauseHeader(tomb, "before");
  const enrolling = store.enrollPasskey();
  const refused = expect(enrolling).rejects.toThrow();
  await started.promise;
  try {
    store.lock();
    gate.release();
    await refused;
    expect(kvGet(tombFileKey(tomb, HEADER_PATH))).toBeNull();
    expect(listTombs()).not.toContain(tomb);
    expect(store.isUnlocked()).toBe(false);
  } finally {
    gate.release();
    await refused;
  }
});

it("freezes edits after an uncertain header commit and safely retries protection", async () => {
  const { store, reopen, recover } = await ambiguousGuest(
    "Before protection",
    "once",
  );
  recover();
  await expect(
    store.saveItem(createItem("note", "Must not be lost")),
  ).rejects.toThrow(/protect/i);
  await store.enrollPasskey();
  store.lock();
  const names = await reopen();
  expect(names).toContain("Before protection");
  expect(names).not.toContain("Must not be lost");
  store.lock();
});

it("can reopen the original protected guest after locking during an uncertain commit", async () => {
  const { store, reopen, recover } = await ambiguousGuest(
    "Recovered after lock",
    "until-lock",
  );
  store.lock();
  recover();
  vi.mocked(kv.kvRefresh).mockRestore();
  vi.mocked(kvSeams.kvSetDurable).mockRestore();
  const names = await reopen();
  expect(names).toContain("Recovered after lock");
  await store.saveItem(createItem("note", "Writable again"));
  store.lock();
});

it("retains a protected guest if the header committed just before lock", async () => {
  const { store, tomb, reopen } = await guest();
  const { started, gate } = pauseHeader(tomb, "after");
  const enrolling = store.enrollPasskey();
  const refused = expect(enrolling).rejects.toThrow();
  await started.promise;
  try {
    store.lock();
    gate.release();
    await refused;
    expect(kvGet(tombFileKey(tomb, HEADER_PATH))).not.toBeNull();
    expect(listTombs()).toContain(tomb);
    await reopen();
    expect(store.isUnlocked()).toBe(true);
    store.lock();
  } finally {
    gate.release();
    await refused;
  }
});

it("keeps an edit made while guest protection is being committed", async () => {
  const { store, tomb, reopen } = await guest();
  const { started, gate } = pauseHeader(tomb, "before");
  const enrolling = store.enrollPasskey();
  await started.promise;
  const saving = store.saveItem(createItem("note", "Edit during protection"));
  try {
    gate.release();
    await enrolling;
    await saving;
    store.lock();
    const names = await reopen();
    expect(names).toContain("Edit during protection");
    store.lock();
  } finally {
    gate.release();
  }
});

it("retries when the registry committed but reported an error", async () => {
  const { store, tomb, reopen } = await guest();
  await store.saveItem(createItem("note", "Still in memory"));
  const actual = vfsSeams.writeRaw;
  let fail = true;
  vi.spyOn(vfsSeams, "writeRaw").mockImplementation(
    async (key, value, vaultKey) => {
      await actual(key, value, vaultKey);
      if (key === TOMBS_REGISTRY_KEY && fail) {
        fail = false;
        throw new Error("storage returned an ambiguous result");
      }
    },
  );
  await expect(store.enrollPasskey()).rejects.toThrow("ambiguous");
  expect(listTombs()).toContain(tomb);
  await store.enrollPasskey();
  store.lock();
  const names = await reopen();
  expect(names).toContain("Still in memory");
  store.lock();
});
