import {
  atRestBinding,
  openAtRest,
  sealAtRest,
} from "@opensesame/app-core/lib/at-rest/cipher.js";
import { atRestReady } from "@opensesame/app-core/lib/at-rest/key.js";
import {
  compiledSecurityProfile,
  resolveDeploymentProfile,
} from "@opensesame/app-core/lib/deployment-profile.js";
import {
  browserResetting,
  haltedWriteError,
  onBrowserResetting,
} from "@opensesame/app-core/lib/storage-halt.js";
import { BACKUP_FILE_DATABASE } from "@opensesame/app-core/lib/storage-ownership.js";
import {
  type BackupSource,
  exportRefusal,
  offlineBackupFile,
} from "@opensesame/app-core/lib/vault/offline-backup-file.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import { sealMark } from "@opensesame/app-core/lib/vault/store-fresh.js";
import { readTombHeader } from "@opensesame/app-core/lib/vault/store-header.js";
import { withBodyWriteLockOrBare } from "@opensesame/app-core/lib/vault/vault-shared-locks.js";
import { openOwnedDatabase } from "@opensesame/app-core/ports.js";
import { isFunction } from "@opensesame/os-domain";
import { z } from "zod";
import { downloadBlob } from "./file-system.js";

type PermissionCheck = (options: {
  mode: "readwrite";
}) => Promise<PermissionState>;
type BackupHandle = FileSystemFileHandle & {
  requestPermission?: PermissionCheck;
  queryPermission?: PermissionCheck;
};

/** File handles are structured-cloneable capabilities. Never store vault contents here. */
export type Binding = {
  handle: BackupHandle;
  digest: string;
  revision: number;
  mark: string;
};

export async function fingerprint(value: string) {
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return Array.from(new Uint8Array(bytes), (n) =>
    n.toString(16).padStart(2, "0"),
  ).join("");
}

function connect(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (browserResetting()) throw haltedWriteError();
    const request = openOwnedDatabase(BACKUP_FILE_DATABASE, 1);
    request.onupgradeneeded = () =>
      request.result.createObjectStore("bindings");
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
}

async function transact<T>(
  mode: IDBTransactionMode,
  operation: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await connect();
  try {
    if (browserResetting()) throw haltedWriteError();
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction("bindings", mode);
      const request = operation(tx.objectStore("bindings"));
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

// IndexedDB structured-clones the native handle. Seal the serializable
// metadata under the device key and bind it to this vault's record.
const metadata = z.object({
  digest: z.string().regex(/^[a-f0-9]{64}$/),
  mark: z.string().regex(/^[a-f0-9]{64}$/),
  revision: z.number().int().nonnegative(),
});

type StoredBinding = { handle: FileSystemFileHandle; sealed: string };

function rowBinding(key: string) {
  return atRestBinding(`idb.${BACKUP_FILE_DATABASE}.bindings`, key);
}

// IndexedDB is shared by every project on an origin. Only remember a
// writable capability when the stamped profile matches the running origin.
export function rememberFile() {
  const profile = resolveDeploymentProfile(
    globalThis.location.origin,
    compiledSecurityProfile(),
  );
  return profile === "dedicated_origin" || profile === "isolated_web_app";
}

const session = new Map<string, Binding>();
onBrowserResetting(() => session.clear());

export const fileBindings = {
  async read(key: string): Promise<Binding | undefined> {
    if (!rememberFile()) return session.get(key);
    const device = await atRestReady();
    if (!device.durable) return undefined;
    const row = await transact<StoredBinding | undefined>("readonly", (store) =>
      store.get(key),
    );
    if (!row) return undefined;
    const text = openAtRest(device.key, rowBinding(key), row.sealed);
    if (!text || row.handle?.kind !== "file")
      throw new Error("Reconnect the backup file.");
    return { handle: row.handle, ...metadata.parse(JSON.parse(text)) };
  },
  async save(key: string, binding: Binding) {
    if (!rememberFile()) {
      session.set(key, binding);
      return key;
    }
    const { handle, ...data } = binding;
    const device = await atRestReady();
    if (!device.durable) throw new Error("File access cannot be remembered.");
    const sealed = sealAtRest(
      device.key,
      rowBinding(key),
      JSON.stringify(data),
    );
    return transact("readwrite", (store) => store.put({ handle, sealed }, key));
  },
  async remove(key: string) {
    if (!rememberFile()) {
      session.delete(key);
      return;
    }
    await transact("readwrite", (store) => store.delete(key));
  },
};

export function canSyncFile() {
  return (
    isFunction(globalThis.showSaveFilePicker) &&
    !!globalThis.indexedDB &&
    !!navigator.locks
  );
}

export function fileScope(vault: BackupSource) {
  return exportRefusal(vault) === null
    ? JSON.stringify([vault.tomb, vault.header?.createdAt])
    : null;
}

type State = "checking" | "off" | "synced" | "paused" | "changed";
type Operation = "refresh" | "stop" | FileSystemFileHandle;

function current(scope: string) {
  const vault = vaultStore.getSnapshot();
  if (browserResetting() || fileScope(vault) !== scope)
    throw new Error("Vault changed");
  return vault;
}

async function write(handle: FileSystemFileHandle, text: string) {
  const stream = await handle.createWritable();
  try {
    await stream.write(text);
    await stream.close();
  } catch (error) {
    await stream.abort().catch(() => undefined);
    throw error;
  }
}

// The store may be replacing both the wrapping header and the sealed body.
// Capture one generation under its lock, then release before external I/O.
function capture(scope: string) {
  return withBodyWriteLockOrBare(current(scope).tomb, async () => {
    const vault = current(scope);
    const header = readTombHeader(vault.tomb);
    const seal = sealMark(vault.tomb);
    if (!header || !seal || fileScope({ ...vault, header }) !== scope)
      throw new Error("Vault changed");
    const file = offlineBackupFile({ ...vault, header });
    const mark = await fingerprint(JSON.stringify([seal, header]));
    return { file, mark, revision: header.bodyRev ?? 0 };
  });
}

/** Re-read the binding inside the cross-tab lock, including after Stop. */
async function update(
  scope: string,
  key: string,
  operation: Operation,
): Promise<State> {
  current(scope);
  if (operation === "stop") {
    await fileBindings.remove(key);
    return "off";
  }
  const previous =
    operation === "refresh" ? await fileBindings.read(key) : undefined;
  const handle = operation === "refresh" ? previous?.handle : operation;
  if (!handle) return "off";
  if (previous) {
    const problem = await checkFile(previous);
    if (problem) return problem;
  }
  const { file, revision, mark } = await capture(scope);
  if (previous && previous.revision > revision) return "paused";
  if (previous?.mark === mark) return "synced";
  const { text } = file;
  const digest = await fingerprint(text);
  current(scope);
  await write(handle, text);
  current(scope);
  await fileBindings.save(key, { handle, mark, revision, digest });
  return "synced";
}

let changes: BroadcastChannel | undefined;
const listeners = new Set<() => void>();
let active: string | null = null;
let state: State = "off";
function publish(next: State) {
  state = next;
  for (const notify of listeners) notify();
}

export const backupFile = {
  subscribe(notify: () => void) {
    listeners.add(notify);
    return () => {
      listeners.delete(notify);
    };
  },
  state: (scope: string) => (active === scope ? state : "checking"),
  async run(scope: string, operation: Operation) {
    try {
      const key = await fingerprint(scope);
      return await navigator.locks.request("vault-backup-file", async () => {
        const result = await update(scope, key, operation);
        if (scope === active) publish(result);
        if (
          operation !== "refresh" &&
          (result === "off" || result === "synced")
        )
          changes?.postMessage("changed");
        return result;
      });
    } catch {
      if (scope === active) publish("paused");
      return "paused" as const;
    }
  },
  async choose(scope: string) {
    try {
      const handle: BackupHandle | undefined =
        await globalThis.showSaveFilePicker?.({
          suggestedName: "opensesame-vault.backup.json",
          types: [
            {
              description: "Encrypted vault",
              accept: { "application/json": [".json"] },
            },
          ],
        });
      if (!handle) return "cancelled" as const;
      if (
        handle.requestPermission &&
        (await handle.requestPermission({ mode: "readwrite" })) !== "granted"
      )
        return "cancelled" as const;
      return backupFile.run(scope, handle);
    } catch (error) {
      if (
        error instanceof DOMException &&
        (error.name === "AbortError" || error.name === "NotAllowedError")
      )
        return "cancelled" as const;
      if (scope === active) publish("paused");
      return "paused" as const;
    }
  },
  async download(scope: string) {
    const {
      file: { text, fileName },
    } = await capture(scope);
    current(scope);
    downloadBlob(new Blob([text], { type: "application/json" }), fileName);
  },
};

/** Local writes work offline, independently of remote backup egress. */
export function observeBackupFile(scope: string) {
  active = scope;
  publish(canSyncFile() ? "checking" : "off");
  let last = "";
  function refresh() {
    const vault = vaultStore.getSnapshot();
    if (fileScope(vault) !== scope || !canSyncFile()) return;
    const next = JSON.stringify([sealMark(vault.tomb), vault.header]);
    if (last === next) return;
    last = next;
    void backupFile.run(scope, "refresh");
  }
  // Only persistent bindings are shared. No handle or vault identifier
  // crosses the channel. Re-read under the same lock as a local change.
  function recheck() {
    last = "";
    refresh();
  }
  if (canSyncFile() && rememberFile()) {
    window.addEventListener("focus", recheck);
    if ("BroadcastChannel" in globalThis) {
      changes = new BroadcastChannel(BACKUP_FILE_DATABASE);
      changes.onmessage = recheck;
    }
  }
  refresh();
  const stop = vaultStore.subscribe(refresh);
  return () => {
    stop();
    window.removeEventListener("focus", recheck);
    changes?.close();
    changes = undefined;
    active = null;
    last = "";
  };
}

async function checkFile(previous: Binding) {
  const { handle } = previous;
  if (
    handle.queryPermission &&
    (await handle.queryPermission({ mode: "readwrite" })) !== "granted"
  )
    return "paused";
  const file = await handle.getFile();
  if ((await fingerprint(await file.text())) !== previous.digest)
    return "changed";
  return null;
}
