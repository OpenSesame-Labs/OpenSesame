import { overlapCast } from "@opensesame/os-domain";
import { isSealedAtRest } from "../lib/at-rest/cipher.js";
import { haltedWriteError, storageWritesHalted } from "../lib/storage-halt.js";
import {
  FILE_PARTS_DIRECTORY,
  ORIGIN_FILES_DATABASE,
  ownsOriginFile,
} from "../lib/storage-ownership.js";
import { openOwnedDatabase } from "../ports.js";

const files = "files";
const parts = "parts";
const missing = () => new DOMException("Missing local file", "NotFoundError");

// The schema records the first backend atomically across tabs. An updated
// browser must keep opening existing records, even when OPFS becomes available.
function open(native?: boolean): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (storageWritesHalted()) throw haltedWriteError();
    const request = openOwnedDatabase(ORIGIN_FILES_DATABASE, 1);
    let blocked = false;
    request.onblocked = () => {
      blocked = true;
      reject(new Error("Local storage blocked"));
    };
    request.onupgradeneeded = () => {
      if (native === undefined || blocked || storageWritesHalted()) {
        request.transaction?.abort();
        return;
      }
      const db = request.result;
      if (native) db.createObjectStore("native");
      else {
        db.createObjectStore(files);
        db.createObjectStore(parts);
      }
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      if (blocked) request.result.close();
      else resolve(request.result);
    };
  });
}

type RecordData = { id: string; body: string | ArrayBuffer };
async function transact<T>(
  store: string,
  mode: IDBTransactionMode,
  start: (table: IDBObjectStore, finish: (value: T) => void) => void,
): Promise<T> {
  const db = await open();
  try {
    if (storageWritesHalted()) throw haltedWriteError();
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(store, mode);
      let value: T;
      tx.oncomplete = () => resolve(value);
      tx.onabort = () => reject(tx.error ?? missing());
      start(tx.objectStore(store), (result) => {
        value = result;
      });
    });
  } finally {
    db.close();
  }
}

function record(
  store: string,
  name: string,
  create = false,
  expected?: string,
  body?: RecordData["body"],
) {
  const writing = create || body !== undefined;
  return transact<RecordData>(
    store,
    writing ? "readwrite" : "readonly",
    (table, finish) => {
      const get: IDBRequest<RecordData | undefined> = table.get(name);
      get.onsuccess = () => {
        const row = get.result;
        if (
          (!row && !create) ||
          (expected && row?.id !== expected) ||
          (writing && storageWritesHalted())
        ) {
          table.transaction.abort();
          return;
        }
        const next = row ?? { id: crypto.randomUUID(), body: "" };
        if (body !== undefined) next.body = body;
        if (!row || body !== undefined) table.put(next, name);
        finish(next);
      };
    },
  );
}

const identities = new WeakMap<FileSystemHandle, string>();
function fileHandle(store: string, name: string, id: string) {
  const handle: FileSystemFileHandle = {
    async createSyncAccessHandle(): Promise<never> {
      throw new DOMException("Asynchronous files only", "NotSupportedError");
    },
    kind: "file",
    name,
    async isSameEntry(other) {
      return identities.get(other) === id;
    },
    async getFile() {
      const { body } = await record(store, name, false, id);
      return new File([body], name);
    },
    async createWritable(): Promise<FileSystemWritableFileStream> {
      let pending: RecordData["body"] | undefined;
      let closed = false;
      // Internal callers publish one complete sealed record per close.
      return overlapCast({
        async write(data: FileSystemWriteChunkType) {
          if (closed || pending !== undefined)
            throw new Error("Invalid local write");
          if (
            store === files &&
            typeof data === "string" &&
            isSealedAtRest(data)
          )
            pending = data;
          else if (store === parts && data instanceof ArrayBuffer)
            pending = data.slice(0);
          else if (store === parts && ArrayBuffer.isView(data))
            pending = new Uint8Array(
              new Uint8Array(data.buffer, data.byteOffset, data.byteLength),
            ).buffer;
          else throw new Error("Expected an encrypted local record");
        },
        async abort() {
          closed = true;
          pending = undefined;
        },
        async close() {
          if (closed || pending === undefined)
            throw new Error("No local write");
          closed = true;
          await record(store, name, false, id, pending);
        },
      });
    },
  };
  identities.set(handle, id);
  return Object.freeze(handle);
}

function directory(store: string): FileSystemDirectoryHandle {
  const root = store === files;
  async function* keys() {
    // Reset deletes the entire owned database, including every file part.
    if (storageWritesHalted()) return;
    const names = await transact<IDBValidKey[]>(
      store,
      "readonly",
      (table, finish) => {
        const get = table.getAllKeys();
        get.onsuccess = () => finish(get.result);
      },
    );
    for (const name of names) if (typeof name === "string") yield name;
  }
  async function getFileHandle(
    name: string,
    options?: FileSystemGetFileOptions,
  ) {
    if (root ? !ownsOriginFile(name) : !/^[A-Za-z0-9_-]{16}$/.test(name))
      throw missing();
    const row = await record(store, name, options?.create);
    return fileHandle(store, name, row.id);
  }
  async function* entries() {
    for await (const name of keys()) yield [name, await getFileHandle(name)];
  }
  const handle: FileSystemDirectoryHandle = overlapCast({
    kind: "directory",
    name: root ? "" : FILE_PARTS_DIRECTORY,
    async isSameEntry(other: FileSystemHandle) {
      return other === handle;
    },
    keys,
    entries,
    getFileHandle,
    async getDirectoryHandle(name: string) {
      if (!root || name !== FILE_PARTS_DIRECTORY) throw missing();
      return directory(parts);
    },
    async removeEntry(name: string) {
      await transact(store, "readwrite", (table, finish) => {
        const remove = table.delete(name);
        remove.onsuccess = () => finish(undefined);
      });
    },
  });
  return Object.freeze(handle);
}

export async function indexedRoot(native: boolean) {
  const db = await open(native);
  try {
    if (db.objectStoreNames.contains(files)) return directory(files);
    if (!native || !db.objectStoreNames.contains("native"))
      throw new Error("Restore browser file access to reopen this vault");
    return null;
  } finally {
    db.close();
  }
}
