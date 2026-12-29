import {
  type BoundaryValue,
  isString,
  overlapCast,
} from "@opensesame/os-domain";
import {
  isSealedAtRest,
  openAtRest,
  sealAtRest,
} from "../lib/at-rest/cipher.js";
import { atRestSettled } from "../lib/at-rest/key.js";
import { INDEX, STORE, openDatabase } from "../lib/encrypted-db/idb.js";
import { type EdbKeys, deriveEdbKeys } from "../lib/encrypted-db/keys.js";
import { haltedWriteError, storageWritesHalted } from "../lib/storage-halt.js";
import {
  FILE_PARTS_DIRECTORY,
  ownsOriginFile,
} from "../lib/storage-ownership.js";
import { openOwnedDatabase } from "../ports.js";

const files = "files",
  parts = "parts";
const missing = () => new DOMException("Missing local file", "NotFoundError");
function identity() {
  const device = atRestSettled();
  if (!device?.durable || storageWritesHalted()) throw haltedWriteError();
  return deriveEdbKeys(device.key, "origin-files");
}
function reopen(name: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = openOwnedDatabase(name, 1);
    req.onupgradeneeded = () => req.transaction?.abort();
    req.onerror = () => reject(req.error);
    req.onsuccess = () => resolve(req.result);
  });
}
type RecordData = { id: string; body: string | ArrayBuffer; x: string[] };
async function transact<T>(
  mode: IDBTransactionMode,
  start: (
    table: IDBObjectStore,
    keys: EdbKeys,
    finish: (value: T) => void,
  ) => void,
): Promise<T> {
  const keys = identity();
  try {
    const db = await reopen(keys.databaseName);
    try {
      if (storageWritesHalted()) throw haltedWriteError();
      return await new Promise<T>((resolve, reject) => {
        const tx = db.transaction(STORE, mode);
        let value: T;
        tx.oncomplete = () => resolve(value);
        tx.onabort = () => reject(tx.error ?? missing());
        start(tx.objectStore(STORE), keys, (result) => {
          value = result;
        });
      });
    } finally {
      db.close();
    }
  } finally {
    keys.wipe();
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
    writing ? "readwrite" : "readonly",
    (table, keys, finish) => {
      const slot = keys.rowId(store, name);
      const get: IDBRequest<RecordData | undefined> = table.get(slot);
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
        const next = row ?? {
          id: crypto.randomUUID(),
          body: "",
          x: [sealAtRest(keys.sealKey, keys.binding(slot), name)],
        };
        if (body !== undefined) next.body = body;
        if (!row || body !== undefined) table.put(next, slot);
        finish(next);
      };
    },
  );
}

function isSealedRecord(chunk: FileSystemWriteChunkType): chunk is string {
  // Browser writes also allow blobs, views and commands. Only primitive text can be a record.
  const input: BoundaryValue = overlapCast(chunk);
  return isString(input) && isSealedAtRest(input);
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
          if (store === files && isSealedRecord(data)) pending = data;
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
    const names = await transact<string[]>("readonly", (table, k, finish) => {
      const result: string[] = [];
      const scan = table.index(INDEX).openKeyCursor();
      scan.onsuccess = () => {
        const c = scan.result;
        if (!c) return finish(result);
        const slot = String(c.primaryKey);
        const name = openAtRest(k.sealKey, k.binding(slot), String(c.key));
        if (!name) {
          table.transaction.abort();
          return;
        }
        if (k.rowId(store, name) === slot) result.push(name);
        c.continue();
      };
    });
    yield* names;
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
      await transact("readwrite", (table, k, finish) => {
        const remove = table.delete(k.rowId(store, name));
        remove.onsuccess = () => finish(undefined);
      });
    },
  });
  return Object.freeze(handle);
}

export async function indexedRoot() {
  const keys = identity();
  try {
    (await openDatabase(keys.databaseName)).close();
    return directory(files);
  } finally {
    keys.wipe();
  }
}
