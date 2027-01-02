import { expect, it, vi } from "vitest";
import * as deadman from "../deadman/state.js";
import * as kv from "../kv.js";
import * as orgs from "../orgs.js";
import * as projects from "../projects.js";
import * as vfs from "../vfs.js";
import { sealTestVault } from "./passkey.test-support.js";
import * as preferences from "./prefs-io.js";
import * as selfAuth from "./self-authenticator.js";
import { newStore } from "./store-ops.fixture.js";
import { enrollTotp } from "./store-totp.fixture.js";
import {
  MARKER_PATH,
  deferred,
  holdProjection,
  installUnlockRacesFixture,
  pendingLegacyTotp,
  pendingTotp,
} from "./store-unlock-races.fixture.js";

installUnlockRacesFixture();
type Store = ReturnType<typeof newStore>;

function checkpoint() {
  const started = deferred();
  const gate = deferred();
  async function hold<T>(operation: Promise<T>) {
    const value = await operation;
    started.release();
    await gate.promise;
    return value;
  }
  return { hold, started: started.promise, release: gate.release };
}

async function during<T, R>(
  held: ReturnType<typeof holdProjection>,
  pending: PromiseLike<R>,
  change: () => T,
) {
  await held.started;
  try {
    return await change();
  } finally {
    held.release();
    await pending;
  }
}

async function sealed() {
  const store = newStore();
  await sealTestVault(store);
  return store;
}

async function reopen(source: Store, path: string, text: string) {
  await vfs.writeFile("personal", path, new TextEncoder().encode(text));
  source.lock();
  return newStore();
}

it("a retired projects hydration never republishes decrypted project names", async () => {
  const source = await sealed();
  const sibling = `prj_${crypto.randomUUID()}`;
  await vfs.registerTomb(sibling);
  const createdAt = "2026-01-01";
  const marker = "Sealed project marker";
  const config = {
    v: 1,
    activeId: "personal",
    projects: [
      { id: "personal", name: "Personal", kind: "personal", createdAt },
      { id: sibling, name: marker, kind: "standard", createdAt },
    ],
  };
  const path = projects.PROJECTS_CONFIG_PATH;
  const store = await reopen(source, path, JSON.stringify(config));
  const held = checkpoint();
  const refresh = kv.kvRefresh;
  vi.spyOn(kv, "kvRefresh").mockImplementation((key, ...args) => {
    const result = refresh(key, ...args);
    return key === vfs.TOMBS_REGISTRY_KEY ? held.hold(result) : result;
  });
  const refused = expect(store.unlockWithPasskey()).rejects.toThrow(
    /no longer pending/,
  );
  await during(held, refused, () => store.lock());
  expect(store.isUnlocked()).toBe(false);
  const names = projects.projectsState().projects.map((p) => p.name);
  expect(names).not.toContain(marker);
});

it("a queued lock before org hydration resumes never restores the sealed selection", async () => {
  const source = await sealed();
  const profile = orgs.ORG_PROFILE_CONFIG_PATH;
  const store = await reopen(source, profile, "SEALED-ORG-MARKER");
  const read = vfs.readFile;
  vi.spyOn(vfs, "readFile").mockImplementation(async (tomb, path) => {
    const bytes = await read(tomb, path);
    if (path === profile) queueMicrotask(() => store.lock());
    return bytes;
  });
  await expect(store.unlockWithPasskey()).rejects.toThrow(/no longer pending/);
  expect(store.isUnlocked()).toBe(false);
  expect(orgs.activeOrgProfileId()).toBe(orgs.GUEST_PROFILE_ID);
});

it("transport refusal clears the original key even when the transport identity changed", async () => {
  const { store, code } = await pendingTotp();
  const held = holdProjection(store);
  const confirm = store.confirmTotp(await code());
  const refused = expect(confirm).rejects.toThrow(/transport changed/);
  await during(held, refused, () => {
    const read = vfs.vfsSeams.readRaw;
    vi.spyOn(vfs.vfsSeams, "readRaw").mockImplementation((key) => read(key));
  });
  store.cancelTotpChallenge();
  expect(store.isUnlocked()).toBe(false);
  await expect(vfs.readFile("personal", MARKER_PATH)).rejects.toMatchObject({
    code: "locked",
  });
});

it("a delayed failed preference write cannot disable a subsequently enabled idle lock", async () => {
  const store = await sealed();
  await store.commitPrefs({ autoLockMinutes: 0, theme: "system" });
  await store.flushPendingWrites();
  const held = checkpoint();
  const read = preferences.readPrefsJson;
  vi.spyOn(preferences, "writePrefsJson").mockRejectedValueOnce(
    new Error("disk write failed"),
  );
  vi.spyOn(preferences, "readPrefsJson").mockImplementationOnce((tomb) =>
    held.hold(read(tomb)),
  );
  store.setPrefs({ theme: "dark" });
  await held.started;
  try {
    store.setPrefs({ autoLockMinutes: 5 });
    held.release();
    await store.flushPendingWrites();
    expect(store.getSnapshot().prefs.autoLockMinutes).toBe(5);
    expect(await read("personal")).toMatchObject({ autoLockMinutes: 5 });
  } finally {
    held.release();
    await store.flushPendingWrites();
  }
});

async function staleRegistration<T>(change: (store: Store) => Promise<T>) {
  const { store, code } = await pendingLegacyTotp();
  const held = checkpoint();
  const register = selfAuth.withSelfAuthenticatorRegistration;
  vi.spyOn(
    selfAuth,
    "withSelfAuthenticatorRegistration",
  ).mockImplementationOnce((...args) => held.hold(register(...args)));
  const confirm = store.confirmTotp(await code());
  const refused = expect(confirm).rejects.toMatchObject({
    code: "stale_operation",
  });
  const before = await during(held, refused, () => change(store));
  expect(store.isUnlocked()).toBe(true);
  return { store, before };
}

it("late legacy authenticator registration cannot copy the old seed into a new guest scope", async () => {
  const { store, before } = await staleRegistration(async (current) => {
    current.lock();
    current.prepareGuestUnlock();
    await current.createGuest();
    return current.activeTomb();
  });
  expect(store.activeTomb()).toBe(before);
  expect(store.getSnapshot().items).toEqual([]);
});

it.each(["removed", "replaced"] as const)(
  "late legacy registration preserves a %s verified factor",
  async (change) => {
    const { store, code } = await pendingLegacyTotp();
    const held = checkpoint();
    const record = deadman.recordDeadmanAuthentication;
    vi.spyOn(deadman, "recordDeadmanAuthentication").mockImplementationOnce(
      (...args) => held.hold(record(...args)),
    );
    const confirm = store.confirmTotp(await code());
    const { current, items } = await during(held, confirm, async () => {
      await store.removeTotp();
      if (change === "replaced") await enrollTotp(store);
      const current = store.getSnapshot().header?.unlocks?.totp;
      if (change === "removed") expect(current).toBeUndefined();
      else expect(current?.selfItemId).toBeTruthy();
      return { current, items: store.getSnapshot().items };
    });
    expect(store.isUnlocked()).toBe(true);
    expect(store.getSnapshot().header?.unlocks?.totp).toEqual(current);
    expect(store.getSnapshot().items).toEqual(items);
  },
);

it("removing a gate during registration prevents its item and header publication", async () => {
  const { store, before } = await staleRegistration(async (current) => {
    await current.removeTotp();
    return current.getSnapshot().items;
  });
  expect(store.getSnapshot().header?.unlocks?.totp).toBeUndefined();
  expect(store.getSnapshot().items).toEqual(before);
});
