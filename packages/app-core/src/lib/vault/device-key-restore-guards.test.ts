/** @vitest-environment jsdom */
/** ADR 0160 §5a. Exercise identity adoption and stale chunks with real sealed exports. */
import { createItem } from "@opensesame/vault-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { webLocksDouble } from "../__tests__/web-locks-double.js";
import { STALE_BUILD, isChunkLoadFailure } from "../chunk-load.js";
import { deviceKeyCarrier } from "../device-identity-carrier.js";
import {
  ensureDeviceIdentityKey,
  forgetDeviceIdentityKeyInFlightForTests,
} from "../device-identity-key.js";
import { kvDelete } from "../kv.js";
import { clearNotices, listNotices } from "../notices.js";
import {
  BODY_PATH,
  HEADER_PATH,
  INDEX_PATH,
  MIGRATION_MARKER_PATH,
  PERSONAL_TOMB,
  readFile,
  tombFileKey,
  vfsFlush,
  writeFile,
} from "../vfs.js";
import { offlineBackupFile, sealedVaultText } from "./offline-backup-file.js";
import { backupKey, sealTestVault } from "./passkey.test-support.js";
import { ATTEMPTS_KEY, VaultStore } from "./store.js";
import { bodyPortOf, installDeviceKeyCarrier } from "./store-device-key.js";
import { storeImportSeams } from "./store-import.js";

const KEY_FILE = "config/device-identity-key";
const TAKE = { adoptIdentity: true } as const;
const carrier = { ...deviceKeyCarrier };

const seams = { ...storeImportSeams };

const GONE = new TypeError(
  "Failed to fetch dynamically imported module: https://example.test/OpenSesame/assets/device-identity-carry-Bvwzak28.js",
);
const unreachable = () => Promise.reject(GONE);

function wipeDevice(): void {
  for (const path of [
    BODY_PATH,
    HEADER_PATH,
    INDEX_PATH,
    MIGRATION_MARKER_PATH,
    KEY_FILE,
  ]) {
    kvDelete(tombFileKey(PERSONAL_TOMB, path));
  }
  kvDelete(ATTEMPTS_KEY);
  forgetDeviceIdentityKeyInFlightForTests();
}

const stores: VaultStore[] = [];
function trackedStore() {
  const store = new VaultStore();
  stores.push(store);
  return store;
}

async function newVault(pin?: string): Promise<VaultStore> {
  const store = trackedStore();
  await sealTestVault(store);
  if (pin) await store.enrollPin(pin);
  installDeviceKeyCarrier(() => bodyPortOf(store));
  return store;
}

const principal = async () =>
  (await ensureDeviceIdentityKey(PERSONAL_TOMB)).principalId;

async function settle(store: VaultStore): Promise<void> {
  await store.flushPendingWrites();
  await vfsFlush();
}

async function exportAndWipe(source: VaultStore) {
  await settle(source);
  const { header, tomb } = source.getSnapshot();
  const { text } = offlineBackupFile({
    status: "unlocked",
    guest: false,
    tomb,
    header,
  });
  source.lock();
  wipeDevice();
  return sealedVaultText(text);
}

async function keyedRestore(withLocks = true) {
  const source = await newVault();
  const id = await principal();
  const text = await exportAndWipe(source);
  if (!withLocks) vi.stubGlobal("navigator", {});
  const target = await newVault();
  return {
    id,
    target,
    restore: async () => target.importSealed(text, await backupKey(text), TAKE),
  };
}
async function reopen() {
  const store = trackedStore();
  store.rehydrate();
  await store.unlockWithPasskey();
  return store;
}
beforeEach(async () => {
  await vfsFlush();
  wipeDevice();
  vi.stubGlobal("navigator", { locks: webLocksDouble() });
  clearNotices();
});

afterEach(async () => {
  const owned = stores.splice(0);
  try {
    await Promise.all(owned.map((store) => store.flushPendingWrites()));
  } finally {
    for (const store of owned)
      if (store.isUnlocked()) store.lock({ recordLastVault: false });
    await vfsFlush();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    Object.assign(deviceKeyCarrier, carrier);
    Object.assign(storeImportSeams, seams);
    clearNotices();
  }
});

describe("a vault another tab gave something to after the choice was made", () => {
  it("refuses, puts the tomb's key back, and leaves the other tab's edit alone", async () => {
    const { target: tabA, id, restore } = await keyedRestore();
    const own = await principal();
    await settle(tabA);

    // Tab B opens the same vault and writes: tab A still holds an empty body.
    const tabB = await reopen();
    await tabB.saveItem(createItem("note", "Written in tab B"));
    await settle(tabB);
    expect(tabA.getSnapshot().items).toHaveLength(0);

    await expect(restore()).rejects.toThrow(
      "This vault changed in another tab. Restore the backup again.",
    );
    forgetDeviceIdentityKeyInFlightForTests();

    expect(await principal()).toBe(own);
    expect(own).not.toBe(id);
    expect(listNotices()).toEqual([]);
    await settle(tabA);
    const next = await reopen();
    expect(next.getSnapshot().items.map((item) => item.name)).toEqual([
      "Written in tab B",
    ]);
  });
});

describe("a browser with no Web Locks", () => {
  it("ignores the choice: the backup's key is not taken and the vault's tomb is left without one", async () => {
    const { target, restore } = await keyedRestore(false);
    await restore();

    await expect(readFile(PERSONAL_TOMB, KEY_FILE)).rejects.toMatchObject({
      code: "not-found",
    });
    expect(bodyPortOf(target).body().deviceIdentityKey).toBeUndefined();
    expect(listNotices()).toEqual([]);
  });
});

describe("a device whose own key record cannot be read", () => {
  it("takes nothing, leaves the record as it is, and does not call the backup's key unusable", async () => {
    const { restore } = await keyedRestore();
    const garbage = new TextEncoder().encode("{ not a key record");
    await writeFile(PERSONAL_TOMB, KEY_FILE, garbage);

    expect(await restore()).toBe(0);
    expect(
      new TextDecoder().decode(await readFile(PERSONAL_TOMB, KEY_FILE)),
    ).toBe("{ not a key record");
    expect(listNotices()).toHaveLength(1);
    const [notice] = listNotices();
    expect(notice?.title).toBe("Identity key not taken");
    expect(notice?.body).toContain("own identity key could not be read");
    expect(notice?.body).not.toContain("cannot use");
    expect(notice?.body).not.toContain("backup was made under");
  });
});

const TARGET_PIN = "13579246";
async function noteRestore() {
  const source = trackedStore();
  await sealTestVault(source);
  await source.enrollPin("48291037");
  await source.saveItem(createItem("note", "Canary"));
  const text = await exportAndWipe(source);
  const target = await newVault(TARGET_PIN);
  const restore = async (take?: typeof TAKE) =>
    target.importSealed(text, await backupKey(text), take);
  async function expectNote(take?: typeof TAKE) {
    expect(await restore(take)).toBe(1);
    expect(target.getSnapshot().items.map((item) => item.name)).toEqual([
      "Canary",
    ]);
  }
  return { text, target, restore, expectNote };
}
describe("restoring a passkey backup", () => {
  it("opens it with its own passkey and brings its items in", async () => {
    await (await noteRestore()).expectNote();
  });

  it("refuses a PIN that is well formed but not the backup's, and writes nothing", async () => {
    const { text, target } = await noteRestore();
    await expect(target.importSealed(text, TARGET_PIN)).rejects.toThrow(
      /passkey/,
    );
    expect(target.getSnapshot().items).toEqual([]);
  });
});

describe("a chunk that cannot load before the restore has written", () => {
  it("stops a restore that takes the identity, with the vault as it was", async () => {
    const { target, restore } = await noteRestore();
    storeImportSeams.trust = unreachable;
    await expect(restore(TAKE)).rejects.toSatisfy(isChunkLoadFailure);
    expect(target.getSnapshot().items).toEqual([]);
    expect(listNotices()).toEqual([]);
  });

  it("is retried whole once the page is current", async () => {
    const { restore, expectNote } = await noteRestore();
    storeImportSeams.trust = unreachable;
    await expect(restore(TAKE)).rejects.toSatisfy(isChunkLoadFailure);
    Object.assign(storeImportSeams, seams);
    await expectNote(TAKE);
  });

  it("does not touch a restore that never asks for the identity", async () => {
    const { expectNote } = await noteRestore();
    Object.assign(storeImportSeams, {
      trust: unreachable,
      keys: unreachable,
      carry: unreachable,
    });
    await expectNote();
  });
});

describe("a chunk that cannot load after the restore has written", () => {
  it("still reports the restore it made, and says what it could not", async () => {
    const { expectNote } = await noteRestore();
    // The backup carries no identity key, so this restore mints one and tells
    // the person so: the notice is the part that cannot load.
    storeImportSeams.carry = unreachable;
    await expectNote(TAKE);
    const [notice] = listNotices();
    expect(notice?.title).toBe("Restored");
    expect(notice?.body).toContain("identity key");
    expect(notice?.body).not.toContain("http");
  });

  it("is told to the person as the page being out of date", () => {
    expect(STALE_BUILD).toContain("out of date");
  });
});
