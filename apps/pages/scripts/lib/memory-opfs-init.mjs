/**
 * In-memory OPFS for a WebKit that throws from `navigator.storage.getDirectory`.
 *
 * Pass `memoryOpfs` to Playwright `context.addInitScript`. The function is
 * self-contained: it must not close over this module. The native directory is
 * tried first and kept when it works; otherwise one memory directory is
 * installed (`__opfsFallbackInstalled`). A WebKit init script can run before
 * `navigator.storage` exists. The flag is set anyway and a memory shim serves
 * `getDirectory` until the real StorageManager appears, so this document does
 * not miss the fallback. Handles keep a stable identity (`isSameEntry`), and a
 * writable accepts write, seek, positioned write,
 * truncate, close, and abort — as methods and as write commands. A plain
 * write at the start of an empty temp file replaces that buffer. With
 * `keepExistingData`, the same write overlays at the cursor and keeps the
 * tail. A seek, a truncate, or a positioned write keeps the other bytes,
 * so chunked writes do not collapse to the last chunk. Offsets are
 * unsigned long long values (number or bigint). Zero is the start of the
 * file: a positioned write there overwrites that byte and keeps the tail.
 *
 * Native OPFS survives a navigation. The memory directory does not, so when
 * the native call throws, file bytes and directory names are stored in
 * IndexedDB (`__opfsFallback`) and copied into the next document's directory
 * before `getDirectory` returns it. Nothing is written there when native
 * OPFS succeeds. After a native root has been returned, a later throw keeps
 * that root. The empty memory directory must not stand in for native bytes.
 */
export function memoryOpfs() {
  const encoder = new TextEncoder();
  const DB_NAME = "__opfsFallback";
  const STORE = "files";

  function ownedBuffer(value) {
    if (value instanceof ArrayBuffer) return new Uint8Array(value.slice(0));
    if (ArrayBuffer.isView(value)) {
      return new Uint8Array(
        value.buffer,
        value.byteOffset,
        value.byteLength,
      ).slice();
    }
    return null;
  }

  async function bytesOf(value) {
    if (typeof value === "string") return encoder.encode(value);
    const owned = ownedBuffer(value);
    if (owned) return owned;
    if (typeof Blob !== "undefined" && value instanceof Blob) {
      return new Uint8Array(await value.arrayBuffer());
    }
    return encoder.encode(String(value ?? ""));
  }

  function isWriteCommand(value) {
    return (
      value &&
      typeof value === "object" &&
      !(value instanceof Blob) &&
      !ArrayBuffer.isView(value) &&
      !(value instanceof ArrayBuffer) &&
      (value.type === "seek" ||
        value.type === "write" ||
        value.type === "truncate")
    );
  }

  /**
   * `write()` returns before the queued job runs. Copy the command and any
   * BufferSource now so a reused object cannot change an earlier chunk.
   * A Blob stays a Blob: its bytes are read later, inside the queue.
   */
  function snapshotChunk(value) {
    if (!isWriteCommand(value)) return ownedBuffer(value) ?? value;
    if (value.type === "seek") {
      return { type: "seek", position: value.position };
    }
    if (value.type === "truncate") {
      return { type: "truncate", size: value.size };
    }
    const owned = ownedBuffer(value.data);
    return {
      type: "write",
      position: value.position,
      data: owned ?? value.data,
    };
  }

  function copyBytes(value) {
    return ownedBuffer(value) ?? new Uint8Array(0);
  }

  /**
   * `FileSystemWritable` offsets are unsigned long long: a number or a bigint.
   * Requiring a number and `> 0` turns every bigint into 0, so the write
   * overwrites the start of the file. Compare a bigint with `0n` and return
   * the integer index. Zero stays zero.
   */
  function byteOffset(value) {
    if (typeof value === "bigint") {
      if (value <= 0n) return 0;
      const max = BigInt(Number.MAX_SAFE_INTEGER);
      return value > max ? Number.MAX_SAFE_INTEGER : Number(value);
    }
    if (typeof value === "number" && Number.isFinite(value) && value > 0) {
      return Math.trunc(value);
    }
    return 0;
  }

  const byPath = new Map();
  let hydrating = false;
  let hydrated = null;
  let dbPromise = null;

  function requestResult(request) {
    return new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () =>
        reject(
          request.error ?? new DOMException("IndexedDB failed", "UnknownError"),
        );
    });
  }

  function txDone(tx) {
    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () =>
        reject(tx.error ?? new DOMException("IndexedDB aborted", "AbortError"));
      tx.onerror = () =>
        reject(
          tx.error ?? new DOMException("IndexedDB failed", "UnknownError"),
        );
    });
  }

  function openDb() {
    if (dbPromise) return dbPromise;
    let pending = null;
    pending = new Promise((resolve, reject) => {
      const idb = globalThis.indexedDB;
      if (!idb) {
        if (dbPromise === pending) dbPromise = null;
        reject(new DOMException("IndexedDB unavailable", "UnknownError"));
        return;
      }
      const request = idb.open(DB_NAME, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => {
        if (dbPromise === pending) dbPromise = null;
        reject(
          request.error ?? new DOMException("IndexedDB failed", "UnknownError"),
        );
      };
      request.onblocked = () => {
        if (dbPromise === pending) dbPromise = null;
        reject(new DOMException("IndexedDB blocked", "UnknownError"));
      };
    });
    dbPromise = pending;
    return pending;
  }

  async function rememberFile(path, bytes) {
    if (hydrating || !path) return;
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const db = await openDb();
    const tx = db.transaction(STORE, "readwrite");
    const done = txDone(tx);
    tx.objectStore(STORE).put(copy, `f:${path}`);
    await done;
  }

  async function rememberDir(path) {
    if (hydrating || !path) return;
    const db = await openDb();
    const tx = db.transaction(STORE, "readwrite");
    const done = txDone(tx);
    tx.objectStore(STORE).put(1, `d:${path}`);
    await done;
  }

  /**
   * Deletes run inside the key request's success handler. Awaiting that
   * request first lets the transaction finish before the deletes are queued.
   */
  function forgetPath(path) {
    if (hydrating || !path) return Promise.resolve();
    return openDb().then(
      (db) =>
        new Promise((resolve, reject) => {
          const tx = db.transaction(STORE, "readwrite");
          const store = tx.objectStore(STORE);
          const request = store.getAllKeys();
          request.onsuccess = () => {
            const prefix = `${path}/`;
            for (const key of request.result) {
              const id = String(key);
              const rest = id.slice(2);
              if (rest === path || rest.startsWith(prefix)) store.delete(key);
            }
          };
          request.onerror = () =>
            reject(
              request.error ??
                new DOMException("IndexedDB failed", "UnknownError"),
            );
          tx.oncomplete = () => resolve();
          tx.onabort = () =>
            reject(
              tx.error ?? new DOMException("IndexedDB aborted", "AbortError"),
            );
          tx.onerror = () =>
            reject(
              tx.error ?? new DOMException("IndexedDB failed", "UnknownError"),
            );
        }),
    );
  }

  async function storedRows() {
    const db = await openDb();
    const tx = db.transaction(STORE, "readonly");
    const store = tx.objectStore(STORE);
    const keysRequest = store.getAllKeys();
    const valuesRequest = store.getAll();
    const done = txDone(tx);
    const keys = await requestResult(keysRequest);
    const values = await requestResult(valuesRequest);
    await done;
    const rows = [];
    for (let index = 0; index < keys.length; index += 1) {
      rows.push([keys[index], values[index]]);
    }
    return rows;
  }

  function makeFile(name, entry) {
    const handle = {
      kind: "file",
      name,
      async isSameEntry(other) {
        return other === handle;
      },
      async getFile() {
        if (entry.gone) throw new DOMException("gone", "NotFoundError");
        return new File([entry.bytes], name);
      },
      async createWritable(options) {
        // Real OPFS starts empty unless keepExistingData is set. A plain
        // write at offset 0 replaces that empty buffer, so a shorter body
        // does not keep a previous tail. keepExistingData copied the file
        // in: the same write overlays and the tail stays until truncate.
        // A seek, a truncate, or an explicit position also overlays, and
        // the cursor advances, so the next chunk is not the whole file.
        const keep = options?.keepExistingData === true;
        let next = keep ? entry.bytes.slice() : new Uint8Array(0);
        let cursor = 0;
        let placed = false;
        let aborted = false;
        let chain = Promise.resolve();
        const enqueue = (job) => {
          const run = chain.then(job, job);
          chain = run.then(
            () => {},
            () => {},
          );
          return run;
        };
        const overlay = (at, chunk) => {
          const start = byteOffset(at);
          const grown = Math.max(next.length, start + chunk.length);
          const merged = new Uint8Array(grown);
          merged.set(next);
          merged.set(chunk, start);
          next = merged;
          cursor = start + chunk.length;
        };
        const apply = async (snap) => {
          if (aborted || entry.gone) return;
          if (isWriteCommand(snap) && snap.type === "seek") {
            cursor = byteOffset(snap.position);
            placed = true;
            return;
          }
          if (isWriteCommand(snap) && snap.type === "truncate") {
            const size = byteOffset(snap.size);
            if (size < next.length) next = next.slice(0, size);
            else if (size > next.length) {
              const grown = new Uint8Array(size);
              grown.set(next);
              next = grown;
            }
            if (cursor > next.length) cursor = next.length;
            placed = true;
            return;
          }
          const explicit =
            isWriteCommand(snap) &&
            snap.type === "write" &&
            snap.position !== undefined;
          const at = explicit ? byteOffset(snap.position) : cursor;
          const payload =
            isWriteCommand(snap) && snap.type === "write" ? snap.data : snap;
          const chunk = await bytesOf(payload);
          if (!keep && !explicit && !placed && at === 0) {
            next = chunk.slice();
            cursor = chunk.length;
            return;
          }
          if (explicit) placed = true;
          overlay(at, chunk);
        };
        const stream = {
          write(value) {
            const snap = snapshotChunk(value);
            return enqueue(() => apply(snap));
          },
          seek(position) {
            return stream.write({ type: "seek", position });
          },
          truncate(size) {
            return stream.write({ type: "truncate", size });
          },
          close() {
            return enqueue(async () => {
              if (aborted || entry.gone) return;
              entry.bytes = next;
              await rememberFile(entry.path, entry.bytes);
            });
          },
          abort() {
            return enqueue(async () => {
              aborted = true;
            });
          },
        };
        return stream;
      },
    };
    return handle;
  }

  function makeDirectory(name, dirPath) {
    const entries = new Map();
    const files = new Map();
    const dir = {
      kind: "directory",
      name,
      async isSameEntry(other) {
        return other === dir;
      },
      async getFileHandle(fileName, options) {
        const childPath = dirPath ? `${dirPath}/${fileName}` : fileName;
        const held = entries.get(fileName);
        if (held?.kind === "directory") {
          throw new DOMException("not a file", "TypeMismatchError");
        }
        if (!held) {
          if (!options?.create) {
            throw new DOMException("gone", "NotFoundError");
          }
          const created = {
            kind: "file",
            bytes: new Uint8Array(0),
            gone: false,
            path: childPath,
          };
          entries.set(fileName, created);
          byPath.set(childPath, created);
          const handle = makeFile(fileName, created);
          files.set(fileName, handle);
          return handle;
        }
        const prior = files.get(fileName);
        if (prior) return prior;
        const handle = makeFile(fileName, held);
        files.set(fileName, handle);
        return handle;
      },
      async getDirectoryHandle(dirName, options) {
        const childPath = dirPath ? `${dirPath}/${dirName}` : dirName;
        const held = entries.get(dirName);
        if (held?.kind === "file") {
          throw new DOMException("not a directory", "TypeMismatchError");
        }
        if (held?.kind === "directory") return held;
        if (!options?.create) {
          throw new DOMException("gone", "NotFoundError");
        }
        const child = makeDirectory(dirName, childPath);
        entries.set(dirName, child);
        if (!hydrating) await rememberDir(childPath);
        return child;
      },
      async removeEntry(entryName) {
        const childPath = dirPath ? `${dirPath}/${entryName}` : entryName;
        const held = entries.get(entryName);
        if (!held) throw new DOMException("gone", "NotFoundError");
        // Mark every file record gone before dropping the name, so a writable
        // opened earlier cannot close back into a file this call removed.
        const prefix = `${childPath}/`;
        if (held.kind === "file") held.gone = true;
        for (const key of [...byPath.keys()]) {
          if (key !== childPath && !key.startsWith(prefix)) continue;
          const record = byPath.get(key);
          if (record) record.gone = true;
          byPath.delete(key);
        }
        const markTree = (node) => {
          if (!node || node.kind === "file") {
            if (node) node.gone = true;
            return;
          }
          if (typeof node.markGone === "function") node.markGone();
        };
        markTree(held);
        entries.delete(entryName);
        files.delete(entryName);
        if (!hydrating) await forgetPath(childPath);
      },
      markGone() {
        for (const [entryName, held] of [...entries]) {
          const childPath = dirPath ? `${dirPath}/${entryName}` : entryName;
          if (held.kind === "file") {
            held.gone = true;
            byPath.delete(childPath);
          } else if (typeof held.markGone === "function") {
            held.markGone();
          }
          entries.delete(entryName);
          files.delete(entryName);
        }
      },
      async *keys() {
        for (const entryName of [...entries.keys()]) yield entryName;
      },
      async *entries() {
        for (const [entryName, held] of [...entries]) {
          if (held.kind === "directory") {
            yield [entryName, held];
            continue;
          }
          yield [entryName, await dir.getFileHandle(entryName)];
        }
      },
      async *values() {
        for await (const [, handle] of dir.entries()) yield handle;
      },
    };
    return dir;
  }

  const root = makeDirectory("", "");

  async function ensureDir(path) {
    let dir = root;
    for (const part of path.split("/")) {
      if (!part) continue;
      dir = await dir.getDirectoryHandle(part, { create: true });
    }
    return dir;
  }

  function hydrate() {
    if (hydrated) return hydrated;
    hydrated = (async () => {
      const rows = await storedRows();
      hydrating = true;
      try {
        const dirs = [];
        const files = [];
        for (const [key, value] of rows) {
          const id = String(key);
          if (id.startsWith("d:")) dirs.push(id.slice(2));
          else if (id.startsWith("f:")) files.push([id.slice(2), value]);
        }
        dirs.sort((left, right) => {
          const depth = left.split("/").length - right.split("/").length;
          if (depth !== 0) return depth;
          if (left < right) return -1;
          if (left > right) return 1;
          return 0;
        });
        for (const path of dirs) await ensureDir(path);
        for (const [path, value] of files) {
          const slash = path.lastIndexOf("/");
          const parentPath = slash < 0 ? "" : path.slice(0, slash);
          const fileName = slash < 0 ? path : path.slice(slash + 1);
          const parent = parentPath ? await ensureDir(parentPath) : root;
          await parent.getFileHandle(fileName, { create: true });
          const entry = byPath.get(path);
          if (entry) entry.bytes = copyBytes(value);
        }
        globalThis.__opfsHydrated = files.length;
      } finally {
        hydrating = false;
      }
    })().catch((error) => {
      hydrated = null;
      globalThis.__opfsPersistError = `${error?.name ?? "Error"}: ${error?.message ?? error}`;
      throw error;
    });
    return hydrated;
  }

  /**
   * Memory mode sticks only when native has never returned a root. After that
   * root exists, a later throw returns it again. Falling through to the empty
   * memory directory would drop native bytes. A throw is not a migration.
   */
  let nativeRoot = null;
  let directoryMode = null;
  let native = null;
  function noteNativeError(error) {
    globalThis.__opfsNativeError = `${error?.name ?? "Error"}: ${error?.message ?? error}`;
  }
  async function getDirectory() {
    if (nativeRoot) {
      if (native) {
        try {
          nativeRoot = await native();
        } catch (error) {
          noteNativeError(error);
        }
      }
      directoryMode = "native";
      globalThis.__opfsMode = "native";
      return nativeRoot;
    }
    if (directoryMode === "memory") {
      globalThis.__opfsMode = "memory";
      await hydrate();
      if (nativeRoot) {
        directoryMode = "native";
        globalThis.__opfsMode = "native";
        return nativeRoot;
      }
      return root;
    }
    if (native) {
      try {
        nativeRoot = await native();
        directoryMode = "native";
        globalThis.__opfsMode = "native";
        return nativeRoot;
      } catch (error) {
        noteNativeError(error);
        if (nativeRoot) {
          directoryMode = "native";
          globalThis.__opfsMode = "native";
          return nativeRoot;
        }
      }
    }
    directoryMode = "memory";
    globalThis.__opfsMode = "memory";
    await hydrate();
    if (nativeRoot) {
      directoryMode = "native";
      globalThis.__opfsMode = "native";
      return nativeRoot;
    }
    return root;
  }
  const install = (target) => {
    if (!target || target === Object.prototype) return;
    try {
      Object.defineProperty(target, "getDirectory", {
        configurable: true,
        writable: true,
        enumerable: true,
        value: getDirectory,
      });
    } catch {
      try {
        target.getDirectory = getDirectory;
      } catch {
        /* this object keeps the native method */
      }
    }
  };
  // Physical ports call StorageManager.prototype.getDirectory. An own property
  // on one StorageManager instance does not intercept that call, so the native
  // method still throws UnknownError.
  function patchStorage(storage) {
    const proto = storage ? Object.getPrototypeOf(storage) : null;
    const original = proto?.getDirectory ?? storage?.getDirectory;
    if (directoryMode !== "memory") {
      native =
        storage && typeof original === "function"
          ? original.bind(storage)
          : null;
    }
    if (!storage) return;
    install(proto);
    install(storage);
  }
  function readPrototypeStorage() {
    try {
      const proto = Object.getPrototypeOf(navigator);
      const desc = proto && Object.getOwnPropertyDescriptor(proto, "storage");
      if (desc?.get) return desc.get.call(navigator) ?? null;
      if (desc && "value" in desc) return desc.value ?? null;
    } catch {
      /* prototype storage is unreadable */
    }
    return null;
  }
  function readOwnStorage() {
    try {
      const desc = Object.getOwnPropertyDescriptor(navigator, "storage");
      if (!desc) return navigator.storage ?? null;
      if (desc.get) return desc.get.call(navigator) ?? null;
      if ("value" in desc) return desc.value ?? null;
    } catch {
      /* own storage is unreadable */
    }
    return null;
  }
  if (globalThis.__opfsFallbackInstalled) return;
  const existing = readPrototypeStorage() ?? readOwnStorage();
  if (existing) {
    globalThis.__opfsFallbackInstalled = true;
    patchStorage(existing);
    return;
  }
  // WebKit runs this init script before `navigator.storage` exists. Install
  // the memory shim now and keep watching so a later StorageManager is patched
  // instead of leaving `__opfsFallbackInstalled` unset for the whole document.
  globalThis.__opfsFallbackInstalled = true;
  const memoryStorage = {};
  install(memoryStorage);
  let adopted = false;
  const adopt = (storage) => {
    if (!storage || adopted || storage === memoryStorage) return;
    adopted = true;
    patchStorage(storage);
    if (globalThis.__opfsFallbackWatch) {
      clearInterval(globalThis.__opfsFallbackWatch);
      globalThis.__opfsFallbackWatch = 0;
    }
    try {
      delete navigator.storage;
    } catch {
      /* the watching getter keeps returning the patched manager */
    }
  };
  const look = () => {
    try {
      adopt(readPrototypeStorage());
    } catch {
      /* navigator went away */
    }
  };
  try {
    Object.defineProperty(navigator, "storage", {
      configurable: true,
      enumerable: true,
      get() {
        const found = readPrototypeStorage();
        if (found) {
          adopt(found);
          return found;
        }
        return memoryStorage;
      },
    });
  } catch {
    try {
      navigator.storage = memoryStorage;
    } catch {
      /* this document has no storage object to attach */
    }
  }
  if (typeof document !== "undefined" && document.addEventListener) {
    document.addEventListener("DOMContentLoaded", look);
    document.addEventListener("readystatechange", look);
  }
  if (typeof addEventListener === "function") {
    addEventListener("load", look);
    addEventListener("pageshow", look);
  }
  let attempts = 0;
  if (globalThis.__opfsFallbackWatch) {
    clearInterval(globalThis.__opfsFallbackWatch);
  }
  const timer = setInterval(() => {
    look();
    attempts += 1;
    if (adopted || attempts >= 120) {
      clearInterval(timer);
      if (globalThis.__opfsFallbackWatch === timer) {
        globalThis.__opfsFallbackWatch = 0;
      }
    }
  }, 25);
  globalThis.__opfsFallbackWatch = timer;
  if (typeof timer.unref === "function") timer.unref();
}
