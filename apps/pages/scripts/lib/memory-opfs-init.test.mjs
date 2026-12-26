import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, describe, it } from "node:test";
import vm from "node:vm";

const source = readFileSync(
  new URL("./memory-opfs-init.mjs", import.meta.url),
  "utf8",
);
const holdMarker = `    const db = await openDb();
    if (entry.gone || byPath.get(entry.path) !== entry) return;`;

function loadRealm() {
  if (!source.includes(holdMarker)) {
    throw new Error(
      "rememberFile no longer rechecks the file record after openDb",
    );
  }
  const instrumented = source.replace(
    holdMarker,
    `    const db = await openDb();
    if (globalThis.__opfsRememberHold) await globalThis.__opfsRememberHold;
    if (entry.gone || byPath.get(entry.path) !== entry) return;`,
  );
  const script = instrumented.replace(
    "export function memoryOpfs()",
    "globalThis.memoryOpfs = function memoryOpfs()",
  );
  const realm = vm.createContext();
  realm.globalThis = realm;
  realm.Uint8Array = Uint8Array;
  realm.ArrayBuffer = ArrayBuffer;
  realm.TextEncoder = TextEncoder;
  realm.Blob = Blob;
  realm.File = File;
  realm.DOMException = DOMException;
  realm.Map = Map;
  realm.Promise = Promise;
  realm.Object = Object;
  vm.runInContext(`"use strict";\n${script}`, realm);
  return realm;
}

const realm = loadRealm();

afterEach(() => {
  realm.__opfsFallbackInstalled = false;
  realm.__opfsRememberHold = undefined;
  realm.indexedDB = undefined;
  realm.navigator = undefined;
});

function makeStorage(native) {
  function StorageProto() {}
  if (native) StorageProto.prototype.getDirectory = native;
  return new StorageProto();
}

function createMemoryIndexedDb() {
  const records = new Map();
  let ready = false;
  const dbApi = {
    objectStoreNames: {
      contains(name) {
        return name === "files" && ready;
      },
    },
    createObjectStore() {
      ready = true;
    },
    transaction(name) {
      if (name !== "files") throw new Error(`unknown store ${name}`);
      const tx = {};
      Object.defineProperty(tx, "oncomplete", {
        configurable: true,
        set(fn) {
          queueMicrotask(() => fn());
        },
      });
      Object.defineProperty(tx, "onabort", { configurable: true, set() {} });
      Object.defineProperty(tx, "onerror", { configurable: true, set() {} });
      tx.objectStore = () => ({
        put(value, key) {
          records.set(key, value);
          return {};
        },
        delete(key) {
          records.delete(key);
          return {};
        },
        getAllKeys() {
          return resultRequest(() => [...records.keys()]);
        },
        getAll() {
          return resultRequest(() => [...records.values()]);
        },
      });
      return tx;
    },
  };

  function resultRequest(compute) {
    const request = {};
    Object.defineProperty(request, "onsuccess", {
      configurable: true,
      set(fn) {
        queueMicrotask(() => {
          request.result = compute();
          fn();
        });
      },
    });
    Object.defineProperty(request, "onerror", { configurable: true, set() {} });
    return request;
  }

  return {
    records,
    open() {
      const request = {};
      let upgrade;
      Object.defineProperty(request, "onupgradeneeded", {
        configurable: true,
        set(fn) {
          upgrade = fn;
        },
      });
      Object.defineProperty(request, "onsuccess", {
        configurable: true,
        set(fn) {
          queueMicrotask(() => {
            request.result = dbApi;
            if (!ready) upgrade?.();
            fn();
          });
        },
      });
      Object.defineProperty(request, "onerror", {
        configurable: true,
        set() {},
      });
      Object.defineProperty(request, "onblocked", {
        configurable: true,
        set() {},
      });
      return request;
    },
  };
}

function install(native, idb = createMemoryIndexedDb()) {
  realm.__opfsFallbackInstalled = false;
  delete realm.__opfsMode;
  delete realm.__opfsNativeError;
  delete realm.__opfsHydrated;
  delete realm.__opfsPersistError;
  realm.__opfsRememberHold = undefined;
  realm.indexedDB = idb;
  const storage = makeStorage(native);
  realm.navigator = { storage };
  realm.memoryOpfs();
  return { storage, idb };
}

async function boot(idb = createMemoryIndexedDb()) {
  const installed = install(
    () => Promise.reject(new DOMException("unsupported", "UnknownError")),
    idb,
  );
  return installed.storage.getDirectory();
}

function holdGate() {
  let release;
  let waiting = 0;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  realm.__opfsRememberHold = {
    then(onFulfilled, onRejected) {
      waiting += 1;
      return gate.then(onFulfilled, onRejected);
    },
  };
  return {
    release,
    get waiting() {
      return waiting;
    },
  };
}

async function waitFor(predicate) {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  throw new Error("timed out waiting for OPFS persistence");
}

async function textOf(root, name) {
  const handle = await root.getFileHandle(name);
  return (await handle.getFile()).text();
}

describe("memory OPFS init", () => {
  it("binds a file put to the record and keeps the recreated file's bytes", async () => {
    assert.ok(source.includes("await rememberFile(entry)"));
    assert.ok(source.includes("directoryFlight"));
    const idb = createMemoryIndexedDb();
    const root = await boot(idb);
    const handle = await root.getFileHandle("note.txt", { create: true });
    const writable = await handle.createWritable();
    await writable.write("OLD");
    const gate = holdGate();
    const closing = writable.close();
    await waitFor(() => gate.waiting >= 1);
    await root.removeEntry("note.txt");
    const replacement = await root.getFileHandle("note.txt", { create: true });
    const next = await replacement.createWritable();
    await next.write("NEW");
    const closingNext = next.close();
    await waitFor(() => gate.waiting >= 2);
    gate.release();
    await closing;
    await closingNext;
    realm.__opfsRememberHold = undefined;

    const reloaded = await boot(idb);
    assert.equal(await textOf(reloaded, "note.txt"), "NEW");
  });

  it("does not resurrect a file removed while close was waiting", async () => {
    const idb = createMemoryIndexedDb();
    const root = await boot(idb);
    const handle = await root.getFileHandle("note.txt", { create: true });
    const writable = await handle.createWritable();
    await writable.write("OLD");
    const gate = holdGate();
    const closing = writable.close();
    await waitFor(() => gate.waiting >= 1);
    await root.removeEntry("note.txt");
    gate.release();
    await closing;
    realm.__opfsRememberHold = undefined;

    const reloaded = await boot(idb);
    await assert.rejects(() => reloaded.getFileHandle("note.txt"), /gone/);
  });

  it("persists a file that is still the same record after close", async () => {
    const idb = createMemoryIndexedDb();
    const root = await boot(idb);
    const handle = await root.getFileHandle("note.txt", { create: true });
    const writable = await handle.createWritable();
    await writable.write("alpha");
    await writable.close();
    const reloaded = await boot(idb);
    assert.equal(await textOf(reloaded, "note.txt"), "alpha");
  });

  it("shares one native probe across overlapping getDirectory calls", async () => {
    let calls = 0;
    let resolveNative;
    const nativeRoot = { kind: "directory", name: "native" };
    let storage;
    function native() {
      calls += 1;
      if (calls === 1) {
        void storage.getDirectory();
        return new Promise((resolve) => {
          resolveNative = resolve;
        });
      }
      return Promise.reject(new DOMException("split", "UnknownError"));
    }
    ({ storage } = install(native));
    const first = storage.getDirectory();
    const second = storage.getDirectory();
    assert.equal(calls, 1);
    resolveNative(nativeRoot);
    assert.equal(await first, nativeRoot);
    assert.equal(await second, nativeRoot);
    assert.equal(realm.__opfsMode, "native");
  });

  it("settles a failed native probe on one memory root for every caller", async () => {
    let calls = 0;
    let rejectNative;
    const { storage } = install(() => {
      calls += 1;
      return new Promise((_, reject) => {
        rejectNative = reject;
      });
    });
    const first = storage.getDirectory();
    const second = storage.getDirectory();
    assert.equal(calls, 1);
    rejectNative(new DOMException("unsupported", "UnknownError"));
    const [left, right] = await Promise.all([first, second]);
    assert.equal(left, right);
    assert.equal(left.kind, "directory");
    assert.equal(realm.__opfsMode, "memory");
    assert.equal(await storage.getDirectory(), left);
    assert.equal(calls, 1);
  });
});
