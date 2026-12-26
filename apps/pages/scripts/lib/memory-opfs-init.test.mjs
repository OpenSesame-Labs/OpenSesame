/** @vitest-environment node */

import { IDBFactory } from "fake-indexeddb";
import FDBObjectStore from "fake-indexeddb/lib/FDBObjectStore";
import { afterEach, describe, expect, it } from "vitest";
import { memoryOpfs } from "./memory-opfs-init.mjs";

function setNavigator(nav) {
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    writable: true,
    value: nav,
  });
}

function resetOpfs() {
  if (globalThis.__opfsFallbackWatch) {
    clearInterval(globalThis.__opfsFallbackWatch);
  }
  delete globalThis.__opfsFallbackWatch;
  delete globalThis.__opfsFallbackInstalled;
  delete globalThis.__opfsMode;
  delete globalThis.__opfsNativeError;
  delete globalThis.__opfsHydrated;
  delete globalThis.__opfsPersistError;
  delete globalThis.indexedDB;
  delete globalThis.navigator;
}

afterEach(resetOpfs);

function storageOnPrototype() {
  let current = null;
  const proto = {};
  Object.defineProperty(proto, "storage", {
    configurable: true,
    enumerable: true,
    get() {
      return current;
    },
  });
  const nav = Object.create(proto);
  setNavigator(nav);
  return {
    nav,
    expose(storage) {
      current = storage;
    },
    manager(directory) {
      const managerProto = {};
      const manager = Object.create(managerProto);
      managerProto.getDirectory =
        directory ??
        (() =>
          Promise.reject(new DOMException("UnknownError", "UnknownError")));
      return manager;
    },
  };
}

function installManager(getDirectory) {
  const managerProto = {};
  const manager = Object.create(managerProto);
  managerProto.getDirectory = getDirectory;
  const proto = { storage: manager };
  const nav = Object.create(proto);
  setNavigator(nav);
  memoryOpfs();
  return manager;
}

function useIndexedDb() {
  globalThis.indexedDB = new IDBFactory();
}

async function readText(root, name) {
  const handle = await root.getFileHandle(name);
  const file = await handle.getFile();
  return file.text();
}

function idbKeys() {
  return new Promise((resolve, reject) => {
    const request = globalThis.indexedDB.open("__opfsFallback", 1);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction("files", "readonly");
      const keysRequest = tx.objectStore("files").getAllKeys();
      keysRequest.onerror = () => reject(keysRequest.error);
      keysRequest.onsuccess = () => {
        resolve([...keysRequest.result].map(String));
        db.close();
      };
    };
  });
}

function idbText(path) {
  return new Promise((resolve, reject) => {
    const request = globalThis.indexedDB.open("__opfsFallback", 1);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction("files", "readonly");
      const getRequest = tx.objectStore("files").get(`f:${path}`);
      getRequest.onerror = () => reject(getRequest.error);
      getRequest.onsuccess = () => {
        const value = getRequest.result;
        resolve(value ? new TextDecoder().decode(value) : undefined);
        db.close();
      };
    };
  });
}

// forgetPath scans keys on a readwrite transaction before it deletes them.
// Abort that scan once so the delete rejects with the rows still stored.
function failNextReadwriteKeyScan() {
  const original = FDBObjectStore.prototype.getAllKeys;
  let armed = true;
  FDBObjectStore.prototype.getAllKeys = function getAllKeys(...args) {
    const request = original.apply(this, args);
    if (armed && this.transaction?.mode === "readwrite") {
      armed = false;
      FDBObjectStore.prototype.getAllKeys = original;
      this.transaction.abort();
    }
    return request;
  };
  return () => {
    if (FDBObjectStore.prototype.getAllKeys !== original) {
      FDBObjectStore.prototype.getAllKeys = original;
    }
  };
}

// getAllKeys and getAll queue success in a microtask. Handlers that are
// attached only after awaiting the first request miss the second result.
function microtaskSplitIdb(entries) {
  const keys = [...entries.keys()];
  const values = [...entries.values()];
  const db = {
    objectStoreNames: { contains: () => true },
    transaction() {
      const tx = {};
      const store = {
        getAllKeys() {
          const request = { result: keys.slice() };
          queueMicrotask(() => {
            request.onsuccess?.();
          });
          return request;
        },
        getAll() {
          const request = { result: values.slice() };
          queueMicrotask(() => {
            request.onsuccess?.();
          });
          return request;
        },
      };
      Object.defineProperty(tx, "oncomplete", {
        configurable: true,
        set(fn) {
          queueMicrotask(() => {
            fn();
          });
        },
      });
      tx.objectStore = () => store;
      return tx;
    },
  };
  return {
    open() {
      const request = { result: db };
      queueMicrotask(() => {
        request.onsuccess?.();
      });
      return request;
    },
  };
}

function reopenMemory() {
  delete globalThis.__opfsFallbackInstalled;
  delete globalThis.__opfsMode;
  delete globalThis.__opfsNativeError;
  delete globalThis.__opfsHydrated;
  delete globalThis.__opfsPersistError;
  return installManager(() =>
    Promise.reject(new DOMException("UnknownError", "UnknownError")),
  );
}

describe("memoryOpfs", () => {
  it("patches StorageManager when navigator.storage is already there", () => {
    const managerProto = {};
    const manager = Object.create(managerProto);
    managerProto.getDirectory = () =>
      Promise.reject(new DOMException("UnknownError", "UnknownError"));
    const proto = { storage: manager };
    const nav = Object.create(proto);
    setNavigator(nav);
    memoryOpfs();
    expect(globalThis.__opfsFallbackInstalled).toBe(true);
    expect(nav.storage).toBe(manager);
    expect(managerProto.getDirectory.name).toBe("getDirectory");
    expect(manager.getDirectory).toBe(managerProto.getDirectory);
  });

  it("installs a memory shim when storage is missing and adopts it later", () => {
    const late = storageOnPrototype();
    memoryOpfs();
    expect(globalThis.__opfsFallbackInstalled).toBe(true);
    expect(typeof late.nav.storage.getDirectory).toBe("function");
    const manager = late.manager();
    const native = manager.getDirectory;
    late.expose(manager);
    expect(late.nav.storage).toBe(manager);
    expect(globalThis.__opfsFallbackInstalled).toBe(true);
    expect(manager.getDirectory).not.toBe(native);
    expect(manager.getDirectory.name).toBe("getDirectory");
  });

  it("keeps the native root when a later getDirectory throws", async () => {
    const firstRoot = { kind: "directory", id: "native-a" };
    const thirdRoot = { kind: "directory", id: "native-b" };
    let step = 0;
    const manager = installManager(() => {
      step += 1;
      if (step === 1) return Promise.resolve(firstRoot);
      if (step === 2) {
        return Promise.reject(new DOMException("busy", "InvalidStateError"));
      }
      return Promise.resolve(thirdRoot);
    });

    await expect(manager.getDirectory()).resolves.toBe(firstRoot);
    expect(globalThis.__opfsMode).toBe("native");

    await expect(manager.getDirectory()).resolves.toBe(firstRoot);
    expect(globalThis.__opfsMode).toBe("native");
    expect(globalThis.__opfsNativeError).toBe("InvalidStateError: busy");

    await expect(manager.getDirectory()).resolves.toBe(thirdRoot);
    expect(globalThis.__opfsMode).toBe("native");
    expect(step).toBe(3);
  });

  it("shares one probe when a slow native success overlaps a fast error", async () => {
    let calls = 0;
    let resolveSlow;
    const nativeRoot = { kind: "directory", id: "slow-native" };
    const manager = installManager(() => {
      calls += 1;
      if (calls === 1) {
        return new Promise((resolve) => {
          resolveSlow = resolve;
        });
      }
      return Promise.reject(new DOMException("split", "UnknownError"));
    });

    const slow = manager.getDirectory();
    const fast = manager.getDirectory();
    expect(calls).toBe(1);
    resolveSlow(nativeRoot);
    const [left, right] = await Promise.all([slow, fast]);
    expect(left).toBe(nativeRoot);
    expect(right).toBe(nativeRoot);
    expect(globalThis.__opfsMode).toBe("native");
    expect(calls).toBe(1);
  });

  it("shares the in-flight probe when native re-enters getDirectory", async () => {
    let calls = 0;
    let resolveSlow;
    const nativeRoot = { kind: "directory", id: "reenter" };
    let manager;
    manager = installManager(() => {
      calls += 1;
      if (calls === 1) {
        void manager.getDirectory();
        return new Promise((resolve) => {
          resolveSlow = resolve;
        });
      }
      return Promise.reject(new DOMException("split", "UnknownError"));
    });

    const pending = manager.getDirectory();
    expect(calls).toBe(1);
    resolveSlow(nativeRoot);
    await expect(pending).resolves.toBe(nativeRoot);
    expect(globalThis.__opfsMode).toBe("native");
    expect(calls).toBe(1);
  });

  it("settles overlapping getDirectory calls on one memory root when native fails", async () => {
    useIndexedDb();
    let calls = 0;
    let rejectNative;
    const manager = installManager(() => {
      calls += 1;
      return new Promise((_, reject) => {
        rejectNative = reject;
      });
    });

    const first = manager.getDirectory();
    const second = manager.getDirectory();
    expect(calls).toBe(1);
    rejectNative(new DOMException("unsupported", "UnknownError"));
    const [left, right] = await Promise.all([first, second]);
    expect(left).toBe(right);
    expect(left.kind).toBe("directory");
    expect(globalThis.__opfsMode).toBe("memory");
    await expect(manager.getDirectory()).resolves.toBe(left);
    expect(calls).toBe(1);
  });

  it("hydrates when getAll and getAllKeys finish in the same microtask", async () => {
    const note = new TextEncoder().encode("sync-note");
    globalThis.indexedDB = microtaskSplitIdb(new Map([["f:note", note]]));
    const manager = installManager(() =>
      Promise.reject(new DOMException("UnknownError", "UnknownError")),
    );
    const root = await manager.getDirectory();
    expect(globalThis.__opfsHydrated).toBe(1);
    expect(await readText(root, "note")).toBe("sync-note");
  }, 4_000);

  it("stays on the memory root when native has never succeeded", async () => {
    useIndexedDb();
    const nativeDir = { kind: "directory", id: "native" };
    let fail = true;
    let nativeCalls = 0;
    const manager = installManager(() => {
      nativeCalls += 1;
      if (fail) {
        return Promise.reject(new DOMException("UnknownError", "UnknownError"));
      }
      return Promise.resolve(nativeDir);
    });

    const memory = await manager.getDirectory();
    expect(globalThis.__opfsMode).toBe("memory");
    expect(memory).not.toBe(nativeDir);
    const again = await manager.getDirectory();
    expect(again).toBe(memory);

    fail = false;
    const third = await manager.getDirectory();
    expect(third).toBe(memory);
    expect(globalThis.__opfsMode).toBe("memory");
    expect(nativeCalls).toBe(1);
  });

  it("applies bigint offsets and lets 0 overwrite the file start", async () => {
    useIndexedDb();
    const manager = installManager(() =>
      Promise.reject(new DOMException("UnknownError", "UnknownError")),
    );
    const root = await manager.getDirectory();
    const handle = await root.getFileHandle("note", { create: true });

    const created = await handle.createWritable();
    await created.write("ab");
    await created.write("cdef");
    await created.close();
    expect(await readText(root, "note")).toBe("abcdef");

    const replaced = await handle.createWritable();
    await replaced.write("Z");
    await replaced.close();
    expect(await readText(root, "note")).toBe("Z");

    const seeded = await handle.createWritable();
    await seeded.write("abcdef");
    await seeded.truncate(3n);
    await seeded.close();
    expect(await readText(root, "note")).toBe("abc");

    const restored = await handle.createWritable({ keepExistingData: true });
    await restored.seek(3);
    await restored.write("def");
    await restored.seek(4);
    await restored.write({ type: "write", position: 2n, data: "Z" });
    await restored.write({ type: "write", position: 0n, data: "Q" });
    await restored.write({ type: "write", position: 0, data: "q" });
    await restored.close();
    expect(await readText(root, "note")).toBe("qbZdef");

    const sought = await handle.createWritable({ keepExistingData: true });
    await sought.seek(2n);
    await sought.write("Y");
    await sought.close();
    expect(await readText(root, "note")).toBe("qbYdef");

    const cleared = await handle.createWritable({ keepExistingData: true });
    await cleared.truncate(0n);
    await cleared.close();
    expect(await readText(root, "note")).toBe("");
  });

  it("rejects a negative or non-finite offset without wiping the file", async () => {
    useIndexedDb();
    const manager = installManager(() =>
      Promise.reject(new DOMException("UnknownError", "UnknownError")),
    );
    const root = await manager.getDirectory();
    const handle = await root.getFileHandle("note", { create: true });
    const writer = await handle.createWritable();
    await writer.write("abcdef");

    await expect(writer.truncate(-1)).rejects.toThrow(TypeError);
    await expect(writer.truncate(-1n)).rejects.toThrow(TypeError);
    await expect(writer.truncate(Number.NaN)).rejects.toThrow(TypeError);
    await expect(writer.truncate(Number.POSITIVE_INFINITY)).rejects.toThrow(
      TypeError,
    );
    await expect(
      writer.write({ type: "write", position: -1, data: "Z" }),
    ).rejects.toThrow(TypeError);
    await expect(
      writer.write({ type: "write", position: -2n, data: "Z" }),
    ).rejects.toThrow(TypeError);

    await writer.close();
    expect(await readText(root, "note")).toBe("abcdef");
  });

  it("uses a native directory that appears after memory mode latched", async () => {
    useIndexedDb();
    const late = storageOnPrototype();
    memoryOpfs();
    const memory = await late.nav.storage.getDirectory();
    expect(globalThis.__opfsMode).toBe("memory");
    const nativeRoot = { kind: "directory", id: "arrived" };
    let nativeCalls = 0;
    const manager = late.manager(() => {
      nativeCalls += 1;
      return Promise.resolve(nativeRoot);
    });
    late.expose(manager);
    expect(late.nav.storage).toBe(manager);
    await expect(late.nav.storage.getDirectory()).resolves.toBe(nativeRoot);
    expect(nativeCalls).toBe(1);
    expect(globalThis.__opfsMode).toBe("native");
    expect(memory).not.toBe(nativeRoot);
  });

  it("keeps fallback bytes when native getDirectory appears after memory writes", async () => {
    useIndexedDb();
    const late = storageOnPrototype();
    memoryOpfs();
    const memory = await late.nav.storage.getDirectory();
    expect(globalThis.__opfsMode).toBe("memory");
    const handle = await memory.getFileHandle("note", { create: true });
    const writer = await handle.createWritable();
    await writer.write("kept");
    await writer.close();
    expect(await idbKeys()).toContain("f:note");

    const nativeRoot = { kind: "directory", id: "arrived" };
    let nativeCalls = 0;
    const manager = late.manager(() => {
      nativeCalls += 1;
      return Promise.resolve(nativeRoot);
    });
    late.expose(manager);
    const still = await late.nav.storage.getDirectory();
    expect(still).toBe(memory);
    expect(globalThis.__opfsMode).toBe("memory");
    expect(nativeCalls).toBe(0);
    expect(await readText(still, "note")).toBe("kept");

    await still.removeEntry("note");
    expect(await idbKeys()).not.toContain("f:note");
    await expect(late.nav.storage.getDirectory()).resolves.toBe(nativeRoot);
    expect(nativeCalls).toBe(1);
    expect(globalThis.__opfsMode).toBe("native");
  });

  it("does not resurrect a file key when close races removeEntry", async () => {
    useIndexedDb();
    const manager = installManager(() =>
      Promise.reject(new DOMException("UnknownError", "UnknownError")),
    );
    const root = await manager.getDirectory();
    const handle = await root.getFileHandle("note", { create: true });
    const seeded = await handle.createWritable();
    await seeded.write("v1");
    await seeded.close();
    expect(await idbKeys()).toContain("f:note");

    const writer = await handle.createWritable();
    await writer.write("v2");
    // rememberFile copies bytes, then waits for IndexedDB. Remove the file
    // inside that copy so the delete transaction is queued before the put.
    let raceArmed = false;
    let removal;
    const originalSet = Uint8Array.prototype.set;
    Uint8Array.prototype.set = function patchedSet(source, offset) {
      const wrote = originalSet.call(this, source, offset);
      if (!raceArmed) return wrote;
      raceArmed = false;
      removal = root.removeEntry("note");
      return wrote;
    };
    try {
      raceArmed = true;
      await expect(writer.close()).rejects.toMatchObject({
        name: "NotFoundError",
      });
      expect(removal).toBeDefined();
      await removal;
    } finally {
      Uint8Array.prototype.set = originalSet;
    }
    expect(await idbKeys()).not.toContain("f:note");
  });

  it("removed directory cannot create or write child files", async () => {
    useIndexedDb();
    const manager = installManager(() =>
      Promise.reject(new DOMException("UnknownError", "UnknownError")),
    );
    const root = await manager.getDirectory();
    const folder = await root.getDirectoryHandle("folder", { create: true });
    const nested = await folder.getDirectoryHandle("nested", { create: true });
    const handle = await folder.getFileHandle("note", { create: true });
    const seeded = await handle.createWritable();
    await seeded.write("secret");
    await seeded.close();
    expect(await idbKeys()).toContain("f:folder/note");

    const writer = await handle.createWritable();
    await writer.write("later");
    await root.removeEntry("folder");
    await expect(writer.close()).rejects.toMatchObject({
      name: "NotFoundError",
    });
    await expect(
      folder.getFileHandle("child", { create: true }),
    ).rejects.toMatchObject({ name: "NotFoundError" });
    await expect(
      nested.getFileHandle("child", { create: true }),
    ).rejects.toMatchObject({ name: "NotFoundError" });
    await expect(
      folder.getDirectoryHandle("more", { create: true }),
    ).rejects.toMatchObject({
      name: "NotFoundError",
    });
    const keys = await idbKeys();
    expect(
      keys.filter((key) => key.startsWith("f:") || key.startsWith("d:")),
    ).toEqual([]);
  });

  it("retries removeEntry when IndexedDB delete fails and does not hydrate those bytes", async () => {
    useIndexedDb();
    const manager = installManager(() =>
      Promise.reject(new DOMException("UnknownError", "UnknownError")),
    );
    const root = await manager.getDirectory();
    const folder = await root.getDirectoryHandle("folder", { create: true });
    const handle = await folder.getFileHandle("note", { create: true });
    const seeded = await handle.createWritable();
    await seeded.write("kept");
    await seeded.close();
    expect(await idbText("folder/note")).toBe("kept");

    const restoreScan = failNextReadwriteKeyScan();
    try {
      await expect(root.removeEntry("folder")).rejects.toMatchObject({
        name: "AbortError",
      });
    } finally {
      restoreScan();
    }

    expect(await readText(folder, "note")).toBe("kept");
    const found = await root.getDirectoryHandle("folder");
    expect(await readText(found, "note")).toBe("kept");
    expect(await idbKeys()).toEqual(
      expect.arrayContaining(["d:folder", "f:folder/note"]),
    );

    const rewritten = await handle.createWritable();
    await rewritten.write("kept-2");
    await rewritten.close();
    expect(await idbText("folder/note")).toBe("kept-2");

    await root.removeEntry("folder");
    await expect(root.getDirectoryHandle("folder")).rejects.toMatchObject({
      name: "NotFoundError",
    });
    const keys = await idbKeys();
    expect(
      keys.filter((key) => key.startsWith("f:") || key.startsWith("d:")),
    ).toEqual([]);

    const next = reopenMemory();
    const nextRoot = await next.getDirectory();
    expect(globalThis.__opfsHydrated).toBe(0);
    await expect(nextRoot.getDirectoryHandle("folder")).rejects.toMatchObject({
      name: "NotFoundError",
    });
    await expect(nextRoot.getFileHandle("note")).rejects.toMatchObject({
      name: "NotFoundError",
    });
  });
});
