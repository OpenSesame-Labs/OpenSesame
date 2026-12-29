/** Installed type timestamps (ADR 0144) and staged folders must survive
 * successful writes and roll back with the rest of the body on failure. */
import { readFileSync } from "node:fs";
import {
  createItem,
  emptyBody,
  syncInstalledTypes,
} from "@opensesame/vault-core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { kvSeams } from "../kv.js";
import { vfsFlush, vfsSeams } from "../vfs.js";
import { bodyBeforeWrite } from "./body-edits.js";
import { resolveItemPath } from "./item-path.js";
import type { VaultStore } from "./store.js";
import { bodyPortOf } from "./store-device-key.js";
import {
  installStoreOperationsFixture,
  newStore,
  passkeyStore,
} from "./store-ops.fixture.js";

const LOCK = readFileSync(
  new URL(
    "../../../../../marketplace/item-types/optional/combination-lock.json",
    import.meta.url,
  ),
  "utf8",
);
const LOCK_ID = "combination-lock";

installStoreOperationsFixture();
afterEach(() => {
  vi.restoreAllMocks();
  syncInstalledTypes({});
});

async function reopen(store: VaultStore) {
  store.lock();
  syncInstalledTypes({});
  const next = newStore();
  await next.unlockWithPasskey();
  return next;
}

async function flush(store: VaultStore) {
  await store.flushPendingWrites();
  await vfsFlush();
}

async function installed() {
  const store = await passkeyStore();
  expect((await store.installItemTypeDefinition(LOCK)).ok).toBe(true);
  const stamped = bodyPortOf(store).body().itemTypesAt?.[LOCK_ID];
  expect(stamped).toMatch(/^\d{4}-/);
  await flush(store);
  return { store, stamps: { [LOCK_ID]: stamped } };
}

describe("itemTypesAt across an unlock", () => {
  it("is restored with the item types when the vault opens again", async () => {
    const { store, stamps } = await installed();
    const body = bodyPortOf(await reopen(store)).body();
    expect(Object.keys(body.itemTypes ?? {})).toEqual([LOCK_ID]);
    expect(body.itemTypesAt).toEqual(stamps);
  });

  it("survives the next write: the stamp is not dropped from the sealed file", async () => {
    const { store, stamps } = await installed();
    const next = await reopen(store);
    await next.addFolder("Later");
    await flush(next);
    expect(bodyPortOf(await reopen(next)).body().itemTypesAt).toEqual(stamps);
  });
});

describe("itemTypesAt when a write fails", () => {
  it("bodyBeforeWrite keeps it", () => {
    const itemTypesAt = { [LOCK_ID]: "2026-10-04T00:00:00.000Z" };
    const body = {
      ...emptyBody(),
      itemTypes: { [LOCK_ID]: LOCK },
      itemTypesAt: { ...itemTypesAt },
    };
    expect(bodyBeforeWrite(body).itemTypesAt).toEqual(itemTypesAt);
  });

  it("a failed seal puts the stamps back with the body", async () => {
    const { store, stamps } = await installed();
    vi.spyOn(vfsSeams, "writeRaw").mockRejectedValue(new Error("disk full"));
    await expect(store.addFolder("Never")).rejects.toThrow("disk full");
    const body = bodyPortOf(store).body();
    expect(body.folders).toEqual([]);
    expect(body.itemTypesAt).toEqual(stamps);
  });
});

it("rolls back a staged folder on write failure and persists it with the item on retry", async () => {
  const store = await passkeyStore();
  const resolved = resolveItemPath("./test/login", null, []);
  const item = {
    ...createItem("note", resolved.name),
    folderId: resolved.folderId,
  };
  const write = vi
    .spyOn(kvSeams, "kvSetDurable")
    .mockRejectedValue(new Error("Test storage full"));
  await expect(store.saveItem(item, resolved.folder)).rejects.toThrow(
    "storage full",
  );
  expect(store.getSnapshot().folders).toEqual([]);
  expect(store.getSnapshot().items).toEqual([]);
  write.mockRestore();

  await store.saveItem(item, resolved.folder);
  const { folders, items } = (await reopen(store)).getSnapshot();
  expect(folders).toEqual([resolved.folder]);
  expect(items[0]).toMatchObject({
    name: "login",
    folderId: resolved.folderId,
  });
});
