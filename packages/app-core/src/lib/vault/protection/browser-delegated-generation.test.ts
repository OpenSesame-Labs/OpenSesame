import * as passkeys from "../passkey-unlock-session.js";
/** Completion holds delegate to actual cryptography; no owner or MAC is supplied. */

import * as vaultCore from "@opensesame/vault-core";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { kvDelete, kvGet } from "../../kv.js";
import { writeLastVaultId } from "../../last-vault.js";
import {
  BODY_PATH,
  HEADER_PATH,
  INDEX_PATH,
  MIGRATION_MARKER_PATH,
  PERSONAL_TOMB,
  tombFileKey,
  vfsFlush,
  vfsSeams,
} from "../../vfs.js";
import { backupKey, sealTestVault } from "../passkey.test-support.js";
import { ATTEMPTS_KEY, VaultStore } from "../store.js";
import { LEGACY_PREFS_KEY } from "../tomb-migration.js";
import * as manifestAuth from "./manifest-auth.js";

const HEADER_KEY = tombFileKey(PERSONAL_TOMB, HEADER_PATH);
const BODY_KEY = tombFileKey(PERSONAL_TOMB, BODY_PATH);
const stores: VaultStore[] = [];
const roots: Uint8Array[] = [];

function gate() {
  let announce = () => {};
  let release = () => {};
  const entered = new Promise<void>((resolve) => {
    announce = resolve;
  });
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  async function pause<T>(value: T) {
    announce();
    await held;
    return value;
  }

  // Observe rejection before releasing the held completion, including on assertion failure.
  async function stale<T, Result>(
    operation: Promise<Result>,
    change: () => Promise<T>,
  ) {
    const refusal = expect(operation).rejects.toMatchObject({
      code: "stale_operation",
    });
    try {
      await entered;
      const result = await change();
      release();
      await refusal;
      return result;
    } finally {
      release();
      await refusal.catch(() => undefined);
    }
  }
  return { pause, stale };
}

async function owner(
  title = "delegated generation control",
  notes = "genuine payload survives refused administration",
) {
  const store = new VaultStore();
  stores.push(store);
  await sealTestVault(store);
  await store.protection.ensureProtectionProjected();
  const item = vaultCore.createItem("note", title);
  item.notes = notes;
  await store.saveItem(item);
  await vfsFlush();
  return { store, item };
}

async function reopen(store: VaultStore) {
  store.lock();
  await store.unlockWithPasskey();
}

function expectItem({ store, item }: Awaited<ReturnType<typeof owner>>) {
  expect(
    store.getSnapshot().items.find((entry) => entry.id === item.id)?.notes,
  ).toBe(item.notes);
}

async function snapshot(store: VaultStore) {
  const header = store.getSnapshot().header;
  if (!header) throw new Error("The genuine owner has no header.");
  const root = await backupKey(store.exportSealed());
  roots.push(root);
  return {
    header: kvGet(HEADER_KEY),
    body: kvGet(BODY_KEY),
    root,
  };
}

async function assertUnchanged(
  store: VaultStore,
  before: Awaited<ReturnType<typeof snapshot>>,
) {
  await vfsFlush();
  const after = await snapshot(store);
  try {
    expect(after.header).toBe(before.header);
    expect(after.body).toBe(before.body);
    expect(after.root).toEqual(before.root);
  } finally {
    after.root.fill(0);
  }
}

beforeEach(async () => {
  await vfsFlush();
  kvDelete(ATTEMPTS_KEY);
  for (const path of [
    HEADER_PATH,
    BODY_PATH,
    INDEX_PATH,
    MIGRATION_MARKER_PATH,
  ]) {
    kvDelete(tombFileKey(PERSONAL_TOMB, path));
  }
  kvDelete(LEGACY_PREFS_KEY);
  writeLastVaultId(PERSONAL_TOMB);
});

afterEach(async () => {
  for (const root of roots.splice(0)) root.fill(0);
  vi.restoreAllMocks();
  for (const store of stores.splice(0)) store.lock();
  await vfsFlush();
});

it("refuses an old preferred-protector operation after its genuine MAC completes in a fresh owner generation", async () => {
  const { store, item } = await owner();
  const record = store.protection
    .listProtectors()
    .find((entry) => entry.kind === "webauthn-prf");
  if (!record) throw new Error("The genuine owner has no passkey protector.");
  const before = await snapshot(store);
  const delivery = gate();
  const actualSeal = manifestAuth.sealAuthenticatedManifest;
  vi.spyOn(manifestAuth, "sealAuthenticatedManifest").mockImplementationOnce(
    async (...args) => delivery.pause(await actualSeal(...args)),
  );
  const pending = store.protection.setPreferred(record.protectorId);
  await delivery.stale(pending, () => reopen(store));
  await assertUnchanged(store, before);
  await store.protection.setPreferred(record.protectorId);
  expect(store.getSnapshot().header?.protection?.preferredProtectorId).toBe(
    record.protectorId,
  );
  await reopen(store);
  expectItem({ store, item });
});

it("refuses an old rotation after its genuine passkey wrap completes in a fresh owner generation", async () => {
  const { store, item } = await owner();
  const before = await snapshot(store);
  const delivery = gate();
  const actualWrap = passkeys.wrapVaultKeyWithCeremony;
  vi.spyOn(passkeys, "wrapVaultKeyWithCeremony").mockImplementationOnce(
    async (...args) => delivery.pause(await actualWrap(...args)),
  );
  const pending = store.protection.rotateCompromisedRoot({ passkey: true });
  await delivery.stale(pending, () => reopen(store));
  await assertUnchanged(store, before);
  const epoch = store.getSnapshot().header?.protection?.rootEpoch;
  if (epoch === undefined)
    throw new Error("The genuine owner has no root epoch.");
  await store.protection.rotateCompromisedRoot({ passkey: true });
  expect(store.getSnapshot().header?.protection?.rootEpoch).toBe(epoch + 1);
  await reopen(store);
  expectItem({ store, item });
});

it("does not restore an older in-memory header over a concurrent committed protector after an unaccepted write fails", async () => {
  const { store, item } = await owner(
    "same-generation control",
    "the actual owner payload",
  );
  await store.enrollPin("83619472");
  await store.protection.ensureProtectionProjected();
  const records = store.protection.listProtectors();
  const password = records.find((record) => record.kind === "webauthn-prf");
  const pin = records.find((record) => record.kind === "pin");
  if (!password || !pin)
    throw new Error("The real owner did not enroll both methods.");
  const delivery = gate();
  const actualWrite = vfsSeams.writeRaw;
  let once = true;
  vi.spyOn(vfsSeams, "writeRaw").mockImplementation(async (...args) => {
    if (args[0] === HEADER_KEY && once) {
      once = false;
      await delivery.pause(undefined);
      throw new Error(
        "Controlled failure before this physical header write was accepted.",
      );
    }
    return actualWrite(...args);
  });
  const pending = store.protection.setPreferred(password.protectorId);
  const committed = await delivery.stale(pending, async () => {
    await store.protection.setPreferred(pin.protectorId);
    return kvGet(HEADER_KEY);
  });
  expect(kvGet(HEADER_KEY)).toBe(committed);
  expect(store.getSnapshot().header?.protection?.preferredProtectorId).toBe(
    pin.protectorId,
  );
  await reopen(store);
  expect(store.getSnapshot().header?.protection?.preferredProtectorId).toBe(
    pin.protectorId,
  );
  expectItem({ store, item });
});
it("refuses a rotation whose actual passkey wrap completes after the owner changed the passkey in the same generation", async () => {
  const { store, item } = await owner(
    "same-generation control",
    "the actual owner payload",
  );
  const delivery = gate();
  const actualWrap = passkeys.wrapVaultKeyWithCeremony;
  vi.spyOn(passkeys, "wrapVaultKeyWithCeremony").mockImplementationOnce(
    async (...args) => delivery.pause(await actualWrap(...args)),
  );
  const pending = store.protection.rotateCompromisedRoot({ passkey: true });
  const { header, body } = await delivery.stale(pending, async () => {
    await store.enrollPasskey();
    return { header: kvGet(HEADER_KEY), body: kvGet(BODY_KEY) };
  });
  await vfsFlush();
  expect(kvGet(HEADER_KEY)).toBe(header);
  expect(kvGet(BODY_KEY)).toBe(body);
  store.lock();
  expect(store.getSnapshot().header?.unlocks?.passkey).toBeDefined();
  await store.unlockWithPasskey();
  expectItem({ store, item });
});
