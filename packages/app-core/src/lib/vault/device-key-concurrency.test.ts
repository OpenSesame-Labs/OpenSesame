/** @vitest-environment jsdom */
import {
  DEVICE_KEY_CLOCK_MARGIN_MS,
  createItem,
  deviceKeyField,
  deviceKeyTimeBounds,
  readDeviceIdentityKeyRecord,
} from "@opensesame/vault-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { genuineRecord } from "../__tests__/device-identity-records.js";
import { webLocksDouble } from "../__tests__/web-locks-double.js";
import {
  forgetDeviceIdentityKeyInFlightForTests,
  writeStoredDeviceIdentityKey,
} from "../device-identity-key.js";
import { kvDelete } from "../kv.js";
import {
  BODY_PATH,
  PERSONAL_TOMB,
  readSealedFile,
  tombFileKey,
  vfsFlush,
} from "../vfs.js";
import { sealTestVault } from "./passkey.test-support.js";
import { VaultStore } from "./store.js";
import { bodyPortOf } from "./store-device-key.js";
import { clearVault } from "./store-ops.fixture.js";

/**
 * Writes that meet (ADR 0160 §5a): an edit from a tab that is behind never
 * drops the identity key another tab published, and deleting a vault never
 * waits on a key being published into it.
 */

/**
 * The tabs a case opened. Each holds the vault's open lease for as long as it
 * is open, and a delete refuses while any tab holds it, so a case closes its
 * tabs when it ends, as the browser would.
 */
const openTabs: VaultStore[] = [];

beforeEach(async () => {
  await vfsFlush();
  clearVault();
  kvDelete(tombFileKey(PERSONAL_TOMB, "config/device-identity-key"));
  forgetDeviceIdentityKeyInFlightForTests();
});

afterEach(async () => {
  for (const tab of openTabs.splice(0)) tab.lock();
  await vfsFlush();
  vi.unstubAllGlobals();
});

async function settled(store: VaultStore): Promise<void> {
  await store.flushPendingWrites();
  await vfsFlush();
}

/** Tab A made the vault; tab B opened it as well, so A is the one that falls behind. */
async function twoTabs() {
  const a = new VaultStore();
  openTabs.push(a);
  await sealTestVault(a);
  await settled(a);
  const b = new VaultStore();
  openTabs.push(b);
  b.rehydrate();
  await b.unlockWithPasskey();
  return { a, b };
}

async function nextVisit(): Promise<VaultStore> {
  const c = new VaultStore();
  openTabs.push(c);
  c.rehydrate();
  await c.unlockWithPasskey();
  return c;
}

describe("an ordinary edit from a tab that is behind", () => {
  beforeEach(() => {
    vi.stubGlobal("navigator", { locks: webLocksDouble() });
  });

  it("does not drop the identity key the other tab published", async () => {
    const { a, b } = await twoTabs();
    const record = await genuineRecord(Date.now() - 1000);
    await bodyPortOf(b).publishKey(deviceKeyField(record));
    await settled(b);
    // A still holds the body it loaded: no key.
    expect(bodyPortOf(a).body().deviceIdentityKey).toBeUndefined();

    await a.saveItem(createItem("note", "Written in tab A"));
    await settled(a);

    const c = await nextVisit();
    expect(
      readDeviceIdentityKeyRecord(bodyPortOf(c).body().deviceIdentityKey)
        ?.keyId,
    ).toBe(record.keyId);
    expect(c.getSnapshot().items.map((item) => item.name)).toEqual([
      "Written in tab A",
    ]);
  });

  it("keeps the other tab's edit too, and seals a revision the header has not passed", async () => {
    const { a, b } = await twoTabs();
    await b.saveItem(createItem("note", "Written in tab B"));
    await settled(b);

    await a.saveItem(createItem("note", "Written in tab A"));
    await settled(a);

    const c = await nextVisit();
    expect(
      c
        .getSnapshot()
        .items.map((item) => item.name)
        .sort(),
    ).toEqual(["Written in tab A", "Written in tab B"]);
  });
});

describe("deleting a vault while a key is being published into it", () => {
  const deadline = (ms: number) =>
    new Promise<"hung">((resolve) => setTimeout(() => resolve("hung"), ms));

  it("settles both: neither waits on the other", async () => {
    const store = new VaultStore();
    await sealTestVault(store);
    await settled(store);
    const field = deviceKeyField(await genuineRecord(Date.now() - 1000));

    const published = bodyPortOf(store).publishKey(field);
    // Let the publish take hold of the body lock before the delete is asked for.
    await new Promise((resolve) => setTimeout(resolve, 0));
    const destroyed = store.destroy();

    const outcome = await Promise.race([
      Promise.allSettled([published, destroyed]),
      deadline(3000),
    ]);
    expect(outcome).not.toBe("hung");
    await vfsFlush();
    expect(readSealedFile(PERSONAL_TOMB, BODY_PATH)).toBeNull();
  });

  it("settles both when the delete is asked for first", async () => {
    const store = new VaultStore();
    await sealTestVault(store);
    await settled(store);
    const field = deviceKeyField(await genuineRecord(Date.now() - 1000));

    const destroyed = store.destroy();
    const published = bodyPortOf(store).publishKey(field);
    const outcome = await Promise.race([
      Promise.allSettled([published, destroyed]),
      deadline(3000),
    ]);
    expect(outcome).not.toBe("hung");
  });
});

/**
 * A key's date and a vault that unlocks again and again (ADR 0160 §5a). The
 * tomb's file is this device's own and is read with no upper bound on its date,
 * so what goes into the body is brought inside the window the body's readers
 * accept (never later than now, never long before the vault existed), and an
 * unlock that finds the body already carrying the key writes nothing.
 */

const DAY = DEVICE_KEY_CLOCK_MARGIN_MS;

/** A vault whose tomb holds a key dated `createdAt`, locked and ready to unlock. */
async function vaultWithTombKeyDated(createdAt: number) {
  vi.stubGlobal("navigator", { locks: webLocksDouble() });
  const store = new VaultStore();
  openTabs.push(store);
  await sealTestVault(store);
  const record = { ...(await genuineRecord(Date.now())), createdAt };
  await writeStoredDeviceIdentityKey(PERSONAL_TOMB, record);
  await settled(store);
  store.lock();
  return { store, record };
}

async function unlockAndSettle(store: VaultStore) {
  await store.unlockWithPasskey();
  await settled(store);
  const port = bodyPortOf(store);
  return { rev: port.body().rev, field: port.body().deviceIdentityKey };
}

describe("a tomb key dated outside the window", () => {
  it("is published with a date the body's readers accept, and later unlocks write nothing", async () => {
    const { store, record } = await vaultWithTombKeyDated(Date.now() + 3 * DAY);
    const first = await unlockAndSettle(store);
    const carried = readDeviceIdentityKeyRecord(first.field);
    expect(carried?.keyId).toBe(record.keyId);
    expect(carried?.createdAt).toBeLessThanOrEqual(Date.now());

    store.lock();
    const second = await unlockAndSettle(store);
    store.lock();
    const third = await unlockAndSettle(store);
    expect(second.rev).toBe(first.rev);
    expect(third.rev).toBe(first.rev);
    expect(third.field).toEqual(first.field);
  });

  it("is published no earlier than the window opens when it is dated before the vault", async () => {
    const { store, record } = await vaultWithTombKeyDated(5);
    const first = await unlockAndSettle(store);
    const { notBefore } = deviceKeyTimeBounds(
      bodyPortOf(store).header()?.createdAt,
    );
    const carried = readDeviceIdentityKeyRecord(
      first.field,
      Date.now(),
      notBefore,
    );
    expect(carried?.keyId).toBe(record.keyId);
    expect(carried?.createdAt).toBeGreaterThanOrEqual(notBefore);

    store.lock();
    const second = await unlockAndSettle(store);
    expect(second.rev).toBe(first.rev);
  });
});

describe("a tomb key in order", () => {
  it("is published once, and a second and third unlock write nothing", async () => {
    const { store } = await vaultWithTombKeyDated(Date.now() - 1000);
    const first = await unlockAndSettle(store);
    store.lock();
    const second = await unlockAndSettle(store);
    store.lock();
    const third = await unlockAndSettle(store);
    expect(second.rev).toBe(first.rev);
    expect(third.rev).toBe(first.rev);
  });
});
