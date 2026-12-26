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
 * unsigned long long values (number or bigint): zero and positive integers
 * only. A negative, non-finite, or non-integer offset throws. Zero is the
 * start of the file: a positioned write there overwrites that byte and keeps
 * the tail.
 *
 * Native OPFS survives a navigation. The memory directory does not, so when
 * the native call throws, file bytes and directory names are stored in
 * IndexedDB (`__opfsFallback`) and copied into the next document's directory
 * before `getDirectory` returns it. Nothing is written there when native
 * OPFS succeeds. After a native root has been returned, a later throw keeps
 * that root. The empty memory directory must not stand in for native bytes.
 * If `removeEntry`'s IndexedDB delete fails, the in-memory name is put back
 * and `gone` is cleared, so a retry can delete it. A native directory that
 * appears after fallback bytes were stored does not replace the memory root
 * until that IndexedDB snapshot is cleared or migrated. Overlapping
 * `getDirectory` calls share one in-flight probe, so a fast native error and
 * a slow native success cannot latch two different roots.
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
   * Zero and positive integers are indexes. A negative bigint used to share
   * the `<= 0n` path with zero and become 0, and a negative or non-finite
   * number did the same, so `truncate(-1)` wiped the file and a bad seek
   * overwrote the start. Those values throw. A positive bigint converts with
   * `Number`; only a value above `MAX_SAFE_INTEGER` clamps.
   */
  function byteOffset(value) {
    if (typeof value === "bigint") {
      if (value < 0n) {
        throw new TypeError("offset is negative");
      }
      const max = BigInt(Number.MAX_SAFE_INTEGER);
      return value > max ? Number.MAX_SAFE_INTEGER : Number(value);
    }
    if (
      typeof value === "number" &&
      Number.isFinite(value) &&
      Number.isInteger(value) &&
      value >= 0
    ) {
      return value === 0 ? 0 : value;
    }
    throw new TypeError("offset is not an unsigned integer");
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

  function pathIsLive(path) {
    const file = byPath.get(path);
    if (file && !file.gone) return true;
    const dir = dirByPath.get(path);
    if (dir && !dir.gone) return true;
    return false;
  }

  async function rememberFile(path, bytes) {
    if (hydrating || !path) return false;
    // close() checks entry.gone, then waits on IndexedDB. removeEntry can
    // mark the file gone and forgetPath can delete its rows during that
    // wait. A put afterwards would resurrect the deleted bytes. Check
    // before the transaction and again after openDb, before put. A false
    // return means the write did not land, so close must not resolve.
    const current = byPath.get(path);
    if (!current || current.gone) return false;
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const db = await openDb();
    const still = byPath.get(path);
    if (still !== current || still.gone) return false;
    const tx = db.transaction(STORE, "readwrite");
    const done = txDone(tx);
    tx.objectStore(STORE).put(copy, `f:${path}`);
    await done;
    const after = byPath.get(path);
    if (after !== current || after.gone) return false;
    return true;
  }

  /**
   * removeEntry marks matching file and directory records gone, then forgetPath
   * can delete their rows while a remember call is still waiting on IndexedDB.
   */
  function markRememberedGone(path) {
    if (!path) return;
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
    const current = dirByPath.get(path);
    if (!current || current.gone) return;
    const db = await openDb();
    const still = dirByPath.get(path);
    if (still !== current || still.gone) return;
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
    markRememberedGone(path);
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
              if (!id.startsWith("f:") && !id.startsWith("d:")) continue;
              const rest = id.slice(2);
              if (rest !== path && !rest.startsWith(prefix)) continue;
              // A create that overlapped this delete now owns the path.
              // Deleting its key would drop bytes the next document hydrates
              // as missing.
              if (pathIsLive(rest)) continue;
              store.delete(key);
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
    // Both handlers go on before either request can finish. A fake IndexedDB
    // reports success in a microtask queued at getAllKeys/getAll time. Awaiting
    // the key request first lets that microtask drop the value result.
    const keysPromise = requestResult(keysRequest);
    const valuesPromise = requestResult(valuesRequest);
    const done = txDone(tx);
    const keys = await keysPromise;
    const values = await valuesPromise;
    await done;
    const rows = [];
    for (let index = 0; index < keys.length; index += 1) {
      rows.push([keys[index], values[index]]);
    }
    return rows;
  }

  function snapshotRecord(held) {
    if (held?.kind === "directory" && typeof held.captureTree === "function") {
      return held.captureTree();
    }
    const path = held?.path;
    return {
      kind: "file",
      gone: Boolean(held?.gone),
      listed: Boolean(path) && byPath.get(path) === held,
    };
  }

  function restoreRecord(held, snap) {
    if (!held || !snap) return;
    if (snap.kind === "directory" && typeof held.restoreTree === "function") {
      held.restoreTree(snap);
      return;
    }
    held.gone = snap.gone;
    if (!held.path) return;
    if (snap.listed) byPath.set(held.path, held);
    else if (byPath.get(held.path) === held) byPath.delete(held.path);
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
              if (aborted) return;
              // A delete that overlapped this close marked the entry gone.
              // Resolving here would report success while discarding the write.
              if (entry.gone) {
                throw new DOMException("gone", "NotFoundError");
              }
              entry.bytes = next;
              const kept = await rememberFile(entry.path, entry.bytes);
              if (!kept || entry.gone) {
                throw new DOMException("gone", "NotFoundError");
              }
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
        if (dir.gone) throw new DOMException("gone", "NotFoundError");
        const childPath = dirPath ? `${dirPath}/${dirName}` : dirName;
        const held = entries.get(dirName);
        if (held?.kind === "file") {
          throw new DOMException("not a directory", "TypeMismatchError");
        }
        if (held?.kind === "directory") {
          if (held.gone) throw new DOMException("gone", "NotFoundError");
          return held;
        }
        if (!options?.create) {
          throw new DOMException("gone", "NotFoundError");
        }
        const child = makeDirectory(dirName, childPath);
        entries.set(dirName, child);
        if (childPath) dirByPath.set(childPath, child);
        if (!hydrating) await rememberDir(childPath);
        return child;
      },
      async removeEntry(entryName) {
        if (dir.gone) throw new DOMException("gone", "NotFoundError");
        const childPath = dirPath ? `${dirPath}/${entryName}` : entryName;
        const held = entries.get(entryName);
        if (!held) throw new DOMException("gone", "NotFoundError");
        // Snapshot first. forgetPath marks records gone before IndexedDB
        // confirms the delete. A rejected delete must put this tree back;
        // otherwise retry throws NotFoundError and the next document hydrates
        // bytes the delete never removed.
        const priorHandle = files.get(entryName) ?? null;
        const snap = snapshotRecord(held);
        // Mark every file and directory record gone before dropping the name,
        // so a writable opened earlier cannot close back into this path, and
        // a removed directory cannot create or write child files.
        if (held.kind === "file" || held.kind === "directory") held.gone = true;
        markRememberedGone(childPath);
        if (typeof held.markGone === "function") held.markGone();
        entries.delete(entryName);
        files.delete(entryName);
        if (hydrating) return;
        try {
          await forgetPath(childPath);
        } catch (error) {
          restoreRecord(held, snap);
          entries.set(entryName, held);
          if (priorHandle) files.set(entryName, priorHandle);
          throw error;
        }
      },
      captureTree() {
        return {
          kind: "directory",
          gone: dir.gone,
          listed: Boolean(dirPath) && dirByPath.get(dirPath) === dir,
          children: [...entries].map(([entryName, child]) => ({
            entryName,
            held: child,
            handle: files.get(entryName) ?? null,
            snap: snapshotRecord(child),
          })),
        };
      },
      restoreTree(snap) {
        dir.gone = Boolean(snap?.gone);
        if (dirPath) {
          if (snap?.listed) dirByPath.set(dirPath, dir);
          else if (dirByPath.get(dirPath) === dir) dirByPath.delete(dirPath);
        }
        entries.clear();
        files.clear();
        for (const child of snap?.children ?? []) {
          entries.set(child.entryName, child.held);
          if (child.handle) files.set(child.entryName, child.handle);
          restoreRecord(child.held, child.snap);
        }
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

  /**
   * Memory mode sticks only when native has never returned a root. After that
   * root exists, a later throw returns it again. Falling through to the empty
   * memory directory would drop native bytes. A throw is not a migration.
   * Fallback bytes already stored in this root or in IndexedDB stay here until
   * that snapshot is cleared or migrated. A fresh native root must not hide
   * them for the rest of the session.
   */
  let nativeRoot = null;
  let directoryMode = null;
  let native = null;
  let nativeFailed = false;
  let directoryFlight = null;
  function noteNativeError(error) {
    globalThis.__opfsNativeError = `${error?.name ?? "Error"}: ${error?.message ?? error}`;
  }
  async function fallbackSnapshotHeld() {
    if (byPath.size > 0 || dirByPath.size > 0) return true;
    try {
      const rows = await storedRows();
      for (const [key] of rows) {
        const id = String(key);
        if (id.startsWith("f:") || id.startsWith("d:")) return true;
      }
    } catch {
      // Unreadable snapshot: stay on the memory root. Swapping would drop
      // bytes this call could not prove were absent.
      return true;
    }
    return false;
  }
  /**
   * The flight promise is stored before settle runs. A second caller that
   * arrives during `native()` — including a re-entrant call from native
   * itself — waits on that same probe instead of latching the other root.
   * The flight is cleared after it settles so a later call can refresh a
   * native root or adopt one that appears after an empty memory snapshot.
   */
  function getDirectory() {
    if (directoryFlight) return directoryFlight;
    let resolveFlight;
    let rejectFlight;
    const flight = new Promise((resolve, reject) => {
      resolveFlight = resolve;
      rejectFlight = reject;
    });
    directoryFlight = flight;
    settleDirectory().then(resolveFlight, rejectFlight);
    flight
      .finally(() => {
        if (directoryFlight === flight) directoryFlight = null;
      })
      .catch(() => {});
    return flight;
  }
  async function settleDirectory() {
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
      // Memory latched because storage was missing, and the real method
      // arrived later. An empty snapshot can move to that native root. A
      // throw is sticky: do not swap roots. Fallback rows stay on this root.
      const nativeReady = Boolean(native) && !nativeFailed && !nativeRoot;
      if (nativeReady && !(await fallbackSnapshotHeld())) {
        try {
          nativeRoot = await native();
          directoryMode = "native";
          globalThis.__opfsMode = "native";
          return nativeRoot;
        } catch (error) {
          nativeFailed = true;
          noteNativeError(error);
        }
      }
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
        nativeFailed = true;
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
    const canBind =
      storage && typeof original === "function" && original !== getDirectory;
    // A missing StorageManager latches memory before any native method exists.
    // Capture the real method when it appears. Do not replace a method saved
    // after native threw: that failure must keep the memory directory.
    if (canBind && (directoryMode !== "memory" || native == null)) {
      native = original.bind(storage);
    } else if (!canBind && directoryMode !== "memory") {
      native = null;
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
