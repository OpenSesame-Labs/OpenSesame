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
  // biome-ignore lint/correctness/noComponentHookFactories: a constructor for a storage stub, not a React component.
  function StorageProto() {}
  if (native) StorageProto.prototype.getDirectory = native;
  return new StorageProto();
}

function createMemoryIndexedDb() {
  const records = new Map();
  let ready = false;

  // Success and completion are scheduled when the request or transaction is
  // created, not from the onsuccess/oncomplete setters. A handler assigned
  // after the event has run does not replay, so a storedRows await between
  // the two requestResult calls loses getAll and hydrate never settles.
  function resultRequest(compute, done) {
    const request = {};
    queueMicrotask(() => {
      request.result = compute();
      try {
        if (typeof request.onsuccess === "function") request.onsuccess();
      } finally {
        done?.();
      }
    });
    return request;
  }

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
      let pending = 0;
      let settled = false;
      const tx = {};
      const finish = () => {
        if (settled || pending !== 0) return;
        settled = true;
        // Commit after request success microtasks, and only if the handler
        // is already assigned. Setting oncomplete later does not replay.
        setTimeout(() => {
          if (typeof tx.oncomplete === "function") tx.oncomplete();
        }, 0);
      };
      queueMicrotask(() => {
        if (pending === 0) finish();
      });
      const track = (compute) => {
        pending += 1;
        return resultRequest(compute, () => {
          pending -= 1;
          if (pending === 0) finish();
        });
      };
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
          return track(() => [...records.keys()]);
        },
        getAll() {
          return track(() => [...records.values()]);
        },
      });
      return tx;
    },
  };

  return {
    records,
    open() {
      const request = {};
      queueMicrotask(() => {
        request.result = dbApi;
        if (!ready && typeof request.onupgradeneeded === "function") {
          request.onupgradeneeded();
        }
        if (typeof request.onsuccess === "function") request.onsuccess();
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
  let timer;
  try {
    return await Promise.race([
      installed.storage.getDirectory(),
      new Promise((_, reject) => {
        timer = setTimeout(
          () => reject(new Error("getDirectory hung in storedRows")),
          500,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

function holdGate() {
  let release;
  let waiting = 0;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  realm.__opfsRememberHold = {
    // biome-ignore lint/suspicious/noThenProperty: an intentional thenable gate the SUT awaits.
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

describe("memory OPFS init", { timeout: 5_000 }, () => {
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

  it("hydrates when getAll settles before its success handler is attached", async () => {
    const idb = createMemoryIndexedDb();
    const root = await boot(idb);
    const handle = await root.getFileHandle("note.txt", { create: true });
    const writable = await handle.createWritable();
    await writable.write("kept");
    await writable.close();

    const reloaded = await boot(idb);
    assert.equal(await textOf(reloaded, "note.txt"), "kept");
  });

  it("does not resurrect a removed directory from a stale handle", async () => {
    const idb = createMemoryIndexedDb();
    const root = await boot(idb);
    const keep = await root.getFileHandle("keep.txt", { create: true });
    const keepWritable = await keep.createWritable();
    await keepWritable.write("stay");
    await keepWritable.close();
    const folder = await root.getDirectoryHandle("notes", { create: true });
    const nested = await folder.getDirectoryHandle("inner", { create: true });
    const note = await folder.getFileHandle("a.txt", { create: true });
    const noteWritable = await note.createWritable();
    await noteWritable.write("secret");
    await noteWritable.close();
    await root.removeEntry("notes");

    await assert.rejects(
      () => folder.getFileHandle("b.txt", { create: true }),
      /gone/,
    );
    await assert.rejects(
      () => folder.getDirectoryHandle("more", { create: true }),
      /gone/,
    );
    await assert.rejects(
      () => nested.getFileHandle("c.txt", { create: true }),
      /gone/,
    );
    await assert.rejects(
      () => nested.getDirectoryHandle("deeper", { create: true }),
      /gone/,
    );
    assert.deepEqual([...idb.records.keys()].map(String).sort(), [
      "f:keep.txt",
    ]);

    const reloaded = await boot(idb);
    assert.equal(await textOf(reloaded, "keep.txt"), "stay");
    await assert.rejects(() => reloaded.getDirectoryHandle("notes"), /gone/);
    await assert.rejects(() => reloaded.getFileHandle("notes"), /gone/);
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

  it("pins native mode after the first success and does not fall through on a later throw", async () => {
    let calls = 0;
    const nativeRoot = { kind: "directory", name: "native" };
    const { storage } = install(() => {
      calls += 1;
      if (calls === 1) return Promise.resolve(nativeRoot);
      return Promise.reject(new DOMException("later", "UnknownError"));
    });
    assert.equal(await storage.getDirectory(), nativeRoot);
    assert.equal(realm.__opfsMode, "native");
    assert.equal(realm.__opfsHydrated, undefined);
    await assert.rejects(storage.getDirectory(), {
      name: "UnknownError",
      message: "later",
    });
    assert.equal(realm.__opfsMode, "native");
    assert.equal(realm.__opfsNativeError, undefined);
    assert.equal(realm.__opfsHydrated, undefined);
    assert.equal(calls, 2);
    await assert.rejects(storage.getDirectory(), { name: "UnknownError" });
    assert.equal(realm.__opfsMode, "native");
    assert.equal(calls, 3);
  });

  it("rejects write and close after removeEntry with NotFoundError", async () => {
    const idb = createMemoryIndexedDb();
    const root = await boot(idb);
    const handle = await root.getFileHandle("note.txt", { create: true });
    const writable = await handle.createWritable();
    await writable.write("secret");
    await root.removeEntry("note.txt");
    await assert.rejects(() => writable.write("more"), {
      name: "NotFoundError",
      message: "gone",
    });
    await assert.rejects(() => writable.close(), {
      name: "NotFoundError",
      message: "gone",
    });
    await assert.rejects(() => handle.getFile(), {
      name: "NotFoundError",
      message: "gone",
    });
    assert.equal([...idb.records.keys()].length, 0);
    const reloaded = await boot(idb);
    await assert.rejects(() => reloaded.getFileHandle("note.txt"), /gone/);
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
