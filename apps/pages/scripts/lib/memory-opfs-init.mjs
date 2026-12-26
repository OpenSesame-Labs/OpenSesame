/**
 * In-memory OPFS for a WebKit that throws from `navigator.storage.getDirectory`.
 *
 * Pass `memoryOpfs` to Playwright `context.addInitScript`. The function is
 * self-contained: it must not close over this module. The native directory is
 * tried first and kept when it works; otherwise one memory directory is
 * installed (`__opfsFallbackInstalled`). Handles keep a stable identity
 * (`isSameEntry`), and a writable accepts write, seek, positioned write,
 * truncate, close, and abort — as methods and as write commands. A plain
 * write at the start of an empty temp file replaces that buffer. With
 * `keepExistingData`, the same write overlays at the cursor and keeps the
 * tail. A seek, a truncate, or a positioned write keeps the other bytes,
 * so chunked writes do not collapse to the last chunk.
 *
 * Native OPFS survives a navigation. The memory directory does not, so when
 * the native call throws, file bytes and directory names are stored in
 * IndexedDB (`__opfsFallback`) and copied into the next document's directory
 * before `getDirectory` returns it. A file put is bound to that file record:
 * if the path was removed and recreated while the write waited, the removed
 * bytes are not stored for the new file. A directory handle that
 * `removeEntry` has marked gone does not create children, so `rememberFile`
 * and `rememberDir` cannot write those paths back. Overlapping
 * `getDirectory` calls share one native-or-memory resolution. Nothing is
 * written there when native OPFS succeeds. That choice sticks for the
 * session: memory stays memory, and once native succeeds a later throw is
 * returned instead of installing the memory directory. A writable opened
 * before `removeEntry` rejects `write` and `close` with `NotFoundError`,
 * the same error `getFile` throws for a removed file.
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

  const byPath = new Map();
  const dirByPath = new Map();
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

  async function rememberFile(entry) {
    if (hydrating || !entry?.path) return;
    // close() snapshots this file object, then waits on IndexedDB.
    // removeEntry can mark it gone and a new file can take the same path
    // during that wait. The path string is not identity: a put would store
    // the removed bytes for the new file. Continue only while the map still
    // holds this object. Check before the transaction and again after openDb.
    if (entry.gone || byPath.get(entry.path) !== entry) return;
    const copy = new Uint8Array(entry.bytes.byteLength);
    copy.set(entry.bytes);
    const db = await openDb();
    if (entry.gone || byPath.get(entry.path) !== entry) return;
    const tx = db.transaction(STORE, "readwrite");
    const done = txDone(tx);
    tx.objectStore(STORE).put(copy, `f:${entry.path}`);
    await done;
  }

  /**
   * removeEntry marks matching file and directory records gone, then forgetPath
   * can delete their rows while a remember call is still waiting on IndexedDB.
   */
  function markRememberedGone(path) {
    const prefix = `${path}/`;
    for (const map of [byPath, dirByPath]) {
      for (const key of [...map.keys()]) {
        if (key !== path && !key.startsWith(prefix)) continue;
        const record = map.get(key);
        if (record) record.gone = true;
        map.delete(key);
      }
    }
  }

  async function rememberDir(path) {
    if (hydrating || !path) return;
    // getDirectoryHandle records the directory, then waits on IndexedDB.
    // removeEntry can mark that directory gone and forgetPath can delete
    // its row during that wait. A put afterwards would resurrect it.
    // Check before the transaction and again after openDb, before put.
    const current = dirByPath.get(path);
    if (!current || current.gone) return;
    const db = await openDb();
    const still = dirByPath.get(path);
    if (!still || still.gone) return;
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
    // Both requests are already in flight. Attach each handler before
    // awaiting either: IndexedDB does not replay a success that landed
    // while this function was still waiting on the other request, and
    // hydrate() would never settle.
    const keysPromise = requestResult(keysRequest);
    const valuesPromise = requestResult(valuesRequest);
    const keys = await keysPromise;
    const values = await valuesPromise;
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
          const start = at > 0 ? at : 0;
          const grown = Math.max(next.length, start + chunk.length);
          const merged = new Uint8Array(grown);
          merged.set(next);
          merged.set(chunk, start);
          next = merged;
          cursor = start + chunk.length;
        };
        const apply = async (snap) => {
          // A removed file matches getFile: write must not resolve as a no-op.
          if (entry.gone) throw new DOMException("gone", "NotFoundError");
          if (aborted) return;
          if (isWriteCommand(snap) && snap.type === "seek") {
            const at = snap.position;
            cursor = typeof at === "number" && at > 0 ? at : 0;
            placed = true;
            return;
          }
          if (isWriteCommand(snap) && snap.type === "truncate") {
            const size = snap.size ?? 0;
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
          const at = explicit
            ? typeof snap.position === "number" && snap.position > 0
              ? snap.position
              : 0
            : cursor;
          const payload =
            isWriteCommand(snap) && snap.type === "write" ? snap.data : snap;
          const chunk = await bytesOf(payload);
          if (entry.gone) throw new DOMException("gone", "NotFoundError");
          if (aborted) return;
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
              if (entry.gone) throw new DOMException("gone", "NotFoundError");
              if (aborted) return;
              entry.bytes = next;
              await rememberFile(entry);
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
      gone: false,
      name,
      async isSameEntry(other) {
        return other === dir;
      },
      async getFileHandle(fileName, options) {
        // Creating here would put the file back into byPath and rememberFile
        // would store the removed directory's path again.
        if (dir.gone) throw new DOMException("gone", "NotFoundError");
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
        // Creating here would register the child and rememberDir would write
        // the removed directory's path back into IndexedDB.
        if (dir.gone) throw new DOMException("gone", "NotFoundError");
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
        dirByPath.set(childPath, child);
        if (!hydrating) await rememberDir(childPath);
        return child;
      },
      async removeEntry(entryName) {
        const childPath = dirPath ? `${dirPath}/${entryName}` : entryName;
        const held = entries.get(entryName);
        if (!held) throw new DOMException("gone", "NotFoundError");
        // Mark every file record gone before dropping the name, so a writable
        // opened earlier cannot close back into a file this call removed.
        if (held.kind === "file" || held.kind === "directory") held.gone = true;
        markRememberedGone(childPath);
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
        dir.gone = true;
        if (dirPath) dirByPath.delete(dirPath);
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

  const storage = navigator.storage;
  if (!storage || globalThis.__opfsFallbackInstalled) return;
  globalThis.__opfsFallbackInstalled = true;
  // Physical ports call StorageManager.prototype.getDirectory. An own property
  // on one StorageManager instance does not intercept that call, so the native
  // method still throws UnknownError.
  const proto = Object.getPrototypeOf(storage);
  const original = proto?.getDirectory ?? storage.getDirectory;
  const native = typeof original === "function" ? original.bind(storage) : null;
  /**
   * Memory and native are both sticky for this document. Once memory
   * fallback is chosen, never return a different native root. Once native
   * OPFS has worked, a later throw stays a throw and does not install the
   * memory directory. The flight promise is assigned before the first await
   * so overlapping callers share that one probe instead of each reading
   * native themselves.
   */
  let directoryMode = null;
  let directoryFlight = null;

  function getDirectory() {
    if (directoryMode === "memory") {
      globalThis.__opfsMode = "memory";
      return hydrate().then(() => root);
    }
    if (directoryMode === "native") {
      globalThis.__opfsMode = "native";
      return Promise.resolve().then(() => native());
    }
    if (directoryFlight) return directoryFlight;
    let resolveFlight;
    let rejectFlight;
    const flight = new Promise((resolve, reject) => {
      resolveFlight = resolve;
      rejectFlight = reject;
    });
    directoryFlight = flight;
    settleDirectory().then(resolveFlight, rejectFlight);
    // `finally` returns a new promise. Swallow that copy so a rejected probe
    // is still reported to the caller without an unhandled rejection here.
    flight
      .finally(() => {
        if (directoryFlight === flight) directoryFlight = null;
      })
      .catch(() => {});
    return flight;
  }

  async function settleDirectory() {
    if (native) {
      try {
        const real = await native();
        directoryMode = "native";
        globalThis.__opfsMode = "native";
        return real;
      } catch (error) {
        // The pin is permanent. This probe can only choose memory when
        // native has not already succeeded for the session.
        if (directoryMode === "native") throw error;
        directoryMode = "memory";
        globalThis.__opfsMode = "memory";
        globalThis.__opfsNativeError = `${error?.name ?? "Error"}: ${error?.message ?? error}`;
      }
    } else {
      directoryMode = "memory";
      globalThis.__opfsMode = "memory";
    }
    await hydrate();
    return root;
  }
  const install = (target) => {
    if (!target) return;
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
  install(proto);
  install(storage);
}
