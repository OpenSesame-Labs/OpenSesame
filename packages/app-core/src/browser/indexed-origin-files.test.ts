import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { configureHost } from "../host.js";
import { clearDatabases } from "../lib/browser-reset-areas.js";
import {
  kvDurability,
  kvFileName,
  kvForgetAll,
  kvGet,
  kvHydrate,
  kvSetDurable,
} from "../lib/kv.js";
import {
  haltStorageWrites,
  resumeStorageWritesForTest,
} from "../lib/storage-halt.js";
import {
  FILE_PARTS_DIRECTORY,
  ORIGIN_FILES_DATABASE,
} from "../lib/storage-ownership.js";
import { originFiles } from "../ports.js";
import { createTestHost } from "../test-host.js";

const key = "tomb/personal/body";
const name = kvFileName(key);
function boot(storage = {}) {
  vi.stubGlobal("navigator", { storage, locks: { request: vi.fn() } });
  configureHost(createTestHost());
  kvForgetAll();
}
beforeEach(() => {
  vi.stubGlobal("indexedDB", new IDBFactory());
  boot();
});
afterEach(() => {
  resumeStorageWritesForTest();
  kvForgetAll();
  vi.unstubAllGlobals();
  configureHost(createTestHost());
});
async function root() {
  const open = originFiles();
  if (!open) throw new Error("Missing file storage");
  return open();
}
it("hydrates only sealed records after restart and a browser storage upgrade", async () => {
  await kvSetDurable(key, "private test body");
  expect(kvDurability()).toBe("persistent");
  const file = await (await root()).getFileHandle(name);
  const raw = await (await file.getFile()).text();
  expect(raw).not.toContain("private test body");
  const getDirectory = vi.fn();
  boot({ getDirectory });
  await kvHydrate([key]);
  expect(kvGet(key)).toBe("private test body");
  expect(getDirectory).not.toHaveBeenCalled();
  const replacement = await (await root()).getFileHandle(name);
  expect(await file.isSameEntry(replacement)).toBe(true);
  await (await root()).removeEntry(name);
  await expect(file.getFile()).rejects.toMatchObject({ name: "NotFoundError" });
});
it("does not shadow an inaccessible native vault with an empty database", async () => {
  boot({
    getDirectory: async () => {
      throw new Error("denied");
    },
  });
  await expect(root()).rejects.toThrow("denied");
  boot();
  await expect(root()).rejects.toThrow(/Restore browser/);
});
it("rejects plaintext and stale closes after deletion and recreation", async () => {
  await kvSetDurable(key, "original");
  const directory = await root();
  const file = await directory.getFileHandle(name);
  const writable = await file.createWritable();
  await expect(writable.write("plaintext")).rejects.toThrow();
  await writable.write(await (await file.getFile()).text());
  await directory.removeEntry(name);
  await kvSetDurable(key, "replacement");
  await expect(writable.close()).rejects.toThrow();
  kvForgetAll();
  await kvHydrate([key]);
  expect(kvGet(key)).toBe("replacement");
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
  await stream.write(new Uint8Array([42]));
  await stream.close();
  const aborted = await file.createWritable();
  await aborted.write(new Uint8Array([0]));
  await aborted.abort();
  expect((await file.getFile()).size).toBe(1);
  expect(new Uint8Array(await (await file.getFile()).arrayBuffer())[0]).toBe(
    42,
  );
  haltStorageWrites();
  await clearDatabases();
  await expect(file.getFile()).rejects.toThrow();
  expect(
    (await indexedDB.databases()).some(
      (db) => db.name === ORIGIN_FILES_DATABASE,
    ),
  ).toBe(false);
});

it("never recreates a database deleted while an old tab is open", async () => {
  await kvSetDurable(key, "old");
  const old = await root();
  await clearDatabases();
  await expect(old.getFileHandle(name, { create: true })).rejects.toThrow();
  expect(
    (await indexedDB.databases()).some(
      (db) => db.name === ORIGIN_FILES_DATABASE,
    ),
  ).toBe(false);
});
