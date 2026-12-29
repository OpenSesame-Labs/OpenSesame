import { createItem } from "@opensesame/vault-core";
import { expect, it, vi } from "vitest";
import * as guestVaultIds from "../guest-vault-id.js";
import { kvGet, kvSet } from "../kv.js";
import * as vfs from "../vfs.js";
import { registerPersistedTomb } from "../vfs-registry.js";
import { recoverIncompleteGuestVaults } from "./guest-vault-promotion.js";
import { installTestPasskeys } from "./passkey.test-support.js";
import * as guestMaterial from "./store-guest-material.js";
import { newStore } from "./store-ops.fixture.js";
import * as tombDestruction from "./store-tomb-destruction.js";
import * as races from "./store-unlock-races.fixture.js";
import * as leases from "./vault-shared-locks.js";

races.installUnlockRacesFixture();

function guestStore() {
  installTestPasskeys();
  return newStore();
}

function expectReleased(tomb: string) {
  const attempt = leases.withExclusiveOpenLease(tomb, async () => true);
  return expect(attempt).resolves.toBe(true);
}

it("does not open a guest vault after a lock while its lease is pending", async () => {
  const store = guestStore();
  const held = races.holdGuestLease();
  const opening = store.createGuest();
  const refused = expect(opening).rejects.toThrow(/generation changed/i);
  await held.started;
  const tomb = vi.mocked(leases.acquireExclusiveGuestLease).mock.calls[0]?.[0];
  if (!tomb) throw new Error("The guest lease was not requested.");
  try {
    store.lock();
    held.release();
    await refused;
    await held.released;
    expect(store.isUnlocked()).toBe(false);
    await expectReleased(tomb);
  } finally {
    held.release();
    await refused;
  }
});

it.each([
  [
    "never deletes a protected vault if a temporary guest tomb name collides",
    "temporary",
  ],
  [
    "refuses promotion over a protected guest missing from the registry",
    "unregistered",
  ],
] as const)("%s", async (_, scenario) => {
  const saved = guestStore();
  await saved.createGuest();
  const tomb = saved.activeTomb();
  await saved.saveItem(createItem("note", "Protected content"));
  await saved.enrollPasskey();
  saved.lock();
  await vfs.vfsFlush();

  if (scenario === "unregistered") await vfs.unregisterTomb(tomb);
  const key = vfs.tombFileKey(tomb, vfs.HEADER_PATH);
  const header = kvGet(key);
  vi.spyOn(guestVaultIds, "newGuestVaultId").mockReturnValueOnce(tomb);
  const temporary = newStore();
  const guestPerson = { id: "local_guest_collision", name: "guest-999" };
  await temporary.createGuest(
    scenario === "temporary" ? { guestPerson } : undefined,
  );
  expect(temporary.activeTomb()).toBe(tomb);
  if (scenario === "unregistered") {
    await expect(temporary.enrollPasskey()).rejects.toThrow(/already exists/i);
  }
  expect(kvGet(key)).toBe(header);
  await temporary.destroy();

  saved.prepareGuestUnlock(tomb);
  await saved.unlockWithPasskey();
  const names = saved.getSnapshot().items.map((item) => item.name);
  expect(names).toContain("Protected content");
  saved.lock();
});

it("does not replace a newer guest when an earlier destruction finishes", async () => {
  const store = guestStore();
  await store.createGuest();
  const started = races.deferred();
  const gate = races.deferred();
  const destroy = tombDestruction.destroyStoredTomb;
  const removal = vi.spyOn(tombDestruction, "destroyStoredTomb");
  removal.mockImplementationOnce(async (...args) => {
    started.release();
    await gate.promise;
    await destroy(...args);
  });
  const destroying = store.destroy();
  await started.promise;
  try {
    await store.createGuest();
    const replacement = store.activeTomb();
    gate.release();
    await destroying;
    expect(store.isUnlocked()).toBe(true);
    expect(store.activeTomb()).toBe(replacement);
  } finally {
    gate.release();
    await destroying;
    store.lock();
  }
});

it("does not publish a guest if lock wins immediately after preparation", async () => {
  const store = guestStore();
  const prepare = guestMaterial.prepareGuestOpen;
  let tomb = "";
  const preparation = vi.spyOn(guestMaterial, "prepareGuestOpen");
  preparation.mockImplementationOnce(async (...args) => {
    const opened = await prepare(...args);
    tomb = opened.scope.tomb;
    queueMicrotask(() => store.lock());
    return opened;
  });
  await expect(store.createGuest()).rejects.toThrow();
  expect(store.isUnlocked()).toBe(false);
  await expectReleased(tomb);
});

async function registeredGuest() {
  const tomb = guestVaultIds.newGuestVaultId();
  await registerPersistedTomb(tomb, () => {}, crypto.randomUUID());
  return tomb;
}

it("recovers only an incomplete promotion whose vault is not open", async () => {
  const tomb = await registeredGuest();
  const body = vfs.tombFileKey(tomb, vfs.BODY_PATH);
  const marker = vfs.tombFileKey(tomb, "promotion.v1");
  kvSet(marker, JSON.stringify([body]));
  kvSet(body, "encrypted body");
  const release = await leases.acquireOpenLease(tomb);
  try {
    await recoverIncompleteGuestVaults([tomb]);
    expect(vfs.listTombs()).toContain(tomb);
    expect(kvGet(body)).toBe("encrypted body");
  } finally {
    await release();
  }
  await recoverIncompleteGuestVaults([tomb]);
  expect(vfs.listTombs()).not.toContain(tomb);
  expect(kvGet(body)).toBeNull();
  expect(kvGet(marker)).toBeNull();
});

it("preserves a completed or uncertain promotion", async () => {
  const complete = await registeredGuest();
  const uncertain = await registeredGuest();
  const header = vfs.tombFileKey(complete, vfs.HEADER_PATH);
  const marker = vfs.tombFileKey(uncertain, "promotion.v1");
  kvSet(header, "protected header");
  kvSet(marker, "invalid recovery record");
  const guests = [complete, uncertain];
  await recoverIncompleteGuestVaults([...guests]);
  expect(vfs.listTombs()).toEqual(expect.arrayContaining(guests));
  expect(kvGet(header)).toBe("protected header");
  expect(kvGet(marker)).toBe("invalid recovery record");
});
