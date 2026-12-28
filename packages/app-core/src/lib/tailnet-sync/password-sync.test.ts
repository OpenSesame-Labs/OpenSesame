/**
 * A passkey synced from one device opens the vault on the others
 * (ADR 0144), and nothing but a device holding the vault key can change it.
 */

import { createItem, wrapVaultKeyWithPassword } from "@opensesame/vault-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Host, configureHost, host } from "../../host.js";

const credentials = new Map<string, Uint8Array<ArrayBuffer>>();

import { SEALED_UNDER_ANOTHER_KEY } from "../vault/store-merge.js";
import type { Device } from "./devices.fixture.js";
import { type MemoryDrive, PAIRING, memoryDrive } from "./drive.fixture.js";

const OLD = "correct horse battery staple";
const NEW = "a different, longer passphrase entirely";
const PIN = "48291573";
const NOW = Date.parse("2026-09-01T00:00:00.000Z");

type DeviceRealm = {
  host: Host;
  onDevice: typeof import("./devices.fixture.js").onDevice;
  engine: typeof import("./engine.js");
  adopt: typeof import("./adopt.js");
  vaultCore: typeof import("@opensesame/vault-core");
};
const realms = new WeakMap<Device, DeviceRealm>();

function realmOf(on: Device): DeviceRealm {
  const realm = realms.get(on);
  if (!realm) throw new Error("device realm is missing");
  return realm;
}

/**
 * Physical devices share neither module lease counts nor a Web Locks manager.
 * Keep each realm alive across switches: an open vault still holds its lease.
 */
async function device(name: string): Promise<Device> {
  vi.resetModules();
  const [fixture, engine, adopt, vaultCore, testHost] = await Promise.all([
    import("./devices.fixture.js"),
    import("./engine.js"),
    import("./adopt.js"),
    import("@opensesame/vault-core"),
    import("../../test-host.js"),
  ]);
  // The fixture has memory files and no other tabs on this device. Do not
  // inherit Node's process-wide navigator.locks across physical devices.
  const deviceHost = testHost.createTestHost({ locks: undefined });
  const { installTestPasskeys } = await import(
    "../vault/passkey.test-support.js"
  );
  installTestPasskeys(credentials);
  const on = fixture.device(name);
  realms.set(on, {
    host: deviceHost,
    onDevice: fixture.onDevice,
    engine,
    adopt,
    vaultCore,
  });
  return on;
}

async function onDevice<T>(on: Device, act: () => Promise<T>): Promise<T> {
  const realm = realmOf(on);
  const previousHost = host();
  configureHost(realm.host);
  try {
    return await realm.onDevice(on, act);
  } finally {
    configureHost(previousHost);
  }
}

function sync(on: Device, drive: MemoryDrive) {
  return onDevice(on, () =>
    realmOf(on).engine.syncOnce(on.store, PAIRING, drive),
  );
}

function tick(minutes = 1): void {
  vi.setSystemTime(Date.now() + minutes * 60_000);
}

/** Set a device up from what the drive holds now, and open it with the synced passkey. */
async function adopt(on: Device, drive: MemoryDrive) {
  const snapshot = drive.snapshot;
  if (!snapshot) throw new Error("the drive is empty");
  await onDevice(on, async () => {
    expect(await realmOf(on).adopt.adoptSnapshot(snapshot)).toBe("adopted");
    on.store.rehydrate();
    await on.store.unlockWithPasskey();
  });
}

/** Lock, then try `password`: true when it opens the vault. */
async function opensWith(on: Device, password?: string): Promise<boolean> {
  return onDevice(on, async () => {
    on.store.lock();
    try {
      if (password) await on.store.unlock(password);
      else await on.store.unlockWithPasskey();
      return true;
    } catch (error) {
      if (error instanceof realmOf(on).vaultCore.WrongPasswordError) {
        return false;
      }
      throw error;
    }
  });
}

async function pairedDevices() {
  const drive = memoryDrive();
  const laptop = await device("laptop");
  const phone = await device("phone");
  await onDevice(laptop, async () => {
    await laptop.store.createWithPasskey();
    await laptop.store.enrollPin(PIN);
    await laptop.store.saveItem(createItem("note", "bank"));
  });
  await sync(laptop, drive);
  await adopt(phone, drive);
  return { drive, laptop, phone };
}

beforeEach(() => {
  credentials.clear();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("passkey-only sealing across devices", () => {
  it("refuses a typed rekey and leaves the synced vault accessible", async () => {
    const { drive, laptop, phone } = await pairedDevices();
    tick();
    await expect(
      onDevice(laptop, () => laptop.store.changeMasterPassword(OLD, NEW)),
    ).rejects.toThrow(/passkey/);
    await sync(laptop, drive);
    await sync(phone, drive);
    expect(await opensWith(phone, NEW)).toBe(false);
    expect(await opensWith(phone)).toBe(true);
    expect(phone.store.getSnapshot().items.map((item) => item.name)).toEqual([
      "bank",
    ]);
    expect(await sync(phone, drive)).toMatchObject({ pushed: false });
  });
  it("opens on a later device using only the synced passkey", async () => {
    const { drive } = await pairedDevices();
    const tablet = await device("tablet");
    await adopt(tablet, drive);
    expect(tablet.store.getSnapshot().header?.wrap).toBeUndefined();
    expect(tablet.store.getSnapshot().status).toBe("unlocked");
  });
  it("keeps the device PIN local", async () => {
    const { laptop, phone } = await pairedDevices();
    expect(phone.store.getSnapshot().header?.unlocks?.pin).toBeUndefined();
    await onDevice(laptop, async () => {
      laptop.store.lock();
      await laptop.store.unlockWithPin(PIN);
    });
    expect(laptop.store.getSnapshot().status).toBe("unlocked");
  });
});

describe("what a drive cannot do", () => {
  it("plant a password by rewriting the header it stores", async () => {
    const { drive, laptop, phone } = await pairedDevices();
    tick();
    await onDevice(laptop, () =>
      laptop.store.saveItem(createItem("note", "more")),
    );
    await sync(laptop, drive);
    const stored = drive.snapshot;
    if (!stored) throw new Error("the drive is empty");
    // A wrap of some other key under a password the drive chose.
    const planted = await wrapVaultKeyWithPassword(
      crypto.getRandomValues(new Uint8Array(32)),
      "the drive's own password",
    );
    drive.snapshot = {
      ...stored,
      header: { ...stored.header, kdf: planted.kdf, wrap: planted.wrap },
    };
    await sync(phone, drive);
    expect(await opensWith(phone, "the drive's own password")).toBe(false);
    expect(await opensWith(phone)).toBe(true);
  });
});

describe("a vault key rotated on another device", () => {
  it("replaces the drive's copy, and the others are told to set up again", async () => {
    const { drive, laptop, phone } = await pairedDevices();
    tick();
    await onDevice(laptop, () =>
      laptop.store.protection.rotateCompromisedRoot({ passkey: true }),
    );
    // The laptop cannot merge the copy under the old key; it replaces it.
    expect(await sync(laptop, drive)).toMatchObject({ pushed: true });
    expect(drive.snapshot?.rootEpoch).toBe(1);

    // The phone cannot open it, says so, and keeps its own vault meanwhile.
    await expect(sync(phone, drive)).rejects.toThrow(SEALED_UNDER_ANOTHER_KEY);
    expect(phone.store.getSnapshot().items.map((item) => item.name)).toEqual([
      "bank",
    ]);

    // Removed from the phone and set up from the drive, it opens again.
    await onDevice(phone, () => phone.store.destroy());
    await adopt(phone, drive);
    expect(phone.store.getSnapshot().items.map((item) => item.name)).toEqual([
      "bank",
    ]);
    expect(await sync(phone, drive)).toMatchObject({ pushed: false });
  });
});

it("refuses password enrollment without stranding a passkey-only peer", async () => {
  const { laptop, drive, phone } = await pairedDevices();
  await expect(
    onDevice(laptop, () => laptop.store.enrollPassword(NEW)),
  ).rejects.toThrow(/passkey/);
  await sync(laptop, drive);
  await sync(phone, drive);
  expect(await opensWith(phone, NEW)).toBe(false);
  expect(await opensWith(phone)).toBe(true);
});
