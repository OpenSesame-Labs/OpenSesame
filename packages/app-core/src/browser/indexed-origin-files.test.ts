import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { configureHost } from "../host.js";
import { indexedDbAtRestKeys } from "../lib/at-rest/idb-key-store.js";
import { atRestReady, forgetAtRestKeyForTest } from "../lib/at-rest/key.js";
import { clearDatabases } from "../lib/browser-reset-areas.js";
import { STORE, request } from "../lib/encrypted-db/idb.js";
import * as kv from "../lib/kv.js";
import {
  haltStorageWrites,
  resumeStorageWritesForTest,
} from "../lib/storage-halt.js";
import {
  AT_REST_DATABASE,
  FILE_PARTS_DIRECTORY,
} from "../lib/storage-ownership.js";
import { openOwnedDatabase, originFiles } from "../ports.js";
import { createTestHost } from "../test-host.js";

const key = "tomb/personal/body";
const name = kv.kvFileName(key);
async function boot(storage = {}) {
  vi.stubGlobal("navigator", { storage, locks: { request: vi.fn() } });
  forgetAtRestKeyForTest();
  configureHost(createTestHost({ atRestKeys: indexedDbAtRestKeys }));
  await atRestReady();
  kv.kvForgetAll();
}
beforeEach(async () => {
  vi.stubGlobal("indexedDB", new IDBFactory());
  await boot();
});
afterEach(() => {
  resumeStorageWritesForTest();
  kv.kvForgetAll();
  vi.unstubAllGlobals();
  forgetAtRestKeyForTest();
  configureHost(createTestHost());
});
async function root() {
  const open = originFiles();
  if (!open) throw new Error("Missing file storage");
  return open();
}
it("hydrates only sealed records after restart and a browser storage upgrade", async () => {
  await kv.kvSetDurable(key, "private test body");
  expect(kv.kvDurability()).toBe("persistent");
  const file = await (await root()).getFileHandle(name);
  const raw = await (await file.getFile()).text();
  expect(raw).not.toContain("private test body");
  const dbName = (await indexedDB.databases()).find(
    (d) => d.name !== AT_REST_DATABASE,
  )?.name;
  if (!dbName) throw new Error("Missing storage");
  const db = await request(openOwnedDatabase(dbName, 1));
  const table = db.transaction(STORE).objectStore(STORE);
  const dump = await Promise.all([
    request(table.getAllKeys()),
    request(table.getAll()),
  ]);
  db.close();
  expect(JSON.stringify(dump)).not.toContain("personal");
  const list = [];
  for await (const n of (await root()).keys()) list.push(n);
  expect(list).toContain(name);
  const getDirectory = vi.fn();
  await boot({ getDirectory });
  await kv.kvHydrate([key]);
  expect(kv.kvGet(key)).toBe("private test body");
  expect(getDirectory).not.toHaveBeenCalled();
  const replacement = await (await root()).getFileHandle(name);
  expect(await file.isSameEntry(replacement)).toBe(true);
  await (await root()).removeEntry(name);
  await expect(file.getFile()).rejects.toMatchObject({ name: "NotFoundError" });
});
it("does not shadow an inaccessible native vault with an empty database", async () => {
  vi.stubGlobal("indexedDB", new IDBFactory());
  await boot({ getDirectory: vi.fn().mockRejectedValue(new Error("denied")) });
  await expect(root()).rejects.toThrow("denied");
  await boot();
  expect(originFiles()).toBeUndefined();
  const getDirectory = vi.fn().mockRejectedValue(new Error("restored"));
  await boot({ getDirectory });
  await expect(root()).rejects.toThrow("restored");
});
it("rejects plaintext and stale closes after deletion and recreation", async () => {
  await kv.kvSetDurable(key, "original");
  const directory = await root();
  const file = await directory.getFileHandle(name);
  const writable = await file.createWritable();
  await expect(writable.write("plaintext")).rejects.toThrow();
  const sealed = await (await file.getFile()).text();
  for (const chunk of [
    new Blob([sealed]),
    new TextEncoder().encode(sealed),
    { type: "write", data: sealed } as const,
  ]) {
    await expect(writable.write(chunk)).rejects.toThrow(
      "Expected an encrypted local record",
    );
  }
  await writable.write(sealed);
  await directory.removeEntry(name);
  await kv.kvSetDurable(key, "replacement");
  await expect(writable.close()).rejects.toThrow();
  kv.kvForgetAll();
  await kv.kvHydrate([key]);
  expect(kv.kvGet(key)).toBe("replacement");
});
it("stores binary parts, aborts writes and leaves no database on reset", async () => {
  const directory = await (await root()).getDirectoryHandle(
    FILE_PARTS_DIRECTORY,
    { create: true },
  );
  const file = await directory.getFileHandle("123456789abcdefg", {
    create: true,
  });
  const stream = await file.createWritable();
  const bytes = new Uint8Array([0, 42, 0]);
  await stream.write(new DataView(bytes.buffer, 1, 1));
  bytes.fill(0);
  await stream.close();
  const aborted = await file.createWritable();
  await aborted.write(new Uint8Array([0]));
  await aborted.abort();
  expect(new Uint8Array(await (await file.getFile()).arrayBuffer())).toEqual(
    new Uint8Array([42]),
  );
  haltStorageWrites();
  await clearDatabases();
  await expect(file.getFile()).rejects.toThrow();
  expect(await indexedDB.databases()).toEqual([]);
});

it("never recreates a database deleted while an old tab is open", async () => {
  await kv.kvSetDurable(key, "old");
  const old = await root();
  await clearDatabases();
  await expect(old.getFileHandle(name, { create: true })).rejects.toThrow();
  expect(await indexedDB.databases()).toEqual([]);
});
