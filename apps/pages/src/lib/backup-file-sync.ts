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
import { kvDurability } from "@opensesame/app-core/lib/kv.js";
import {
  browserResetting,
  haltedWriteError,
  onBrowserResetting,
} from "@opensesame/app-core/lib/storage-halt.js";
import { BACKUP_FILE_DATABASE } from "@opensesame/app-core/lib/storage-ownership.js";
import { MAX_OFFLINE_BACKUP_BYTES } from "@opensesame/app-core/lib/vault/offline-backup.js";
import {
  type BackupSource,
  exportRefusal,
  offlineBackupFile,
  syncLocalCopy,
} from "@opensesame/app-core/lib/vault/offline-backup-file.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import { sealMark } from "@opensesame/app-core/lib/vault/store-fresh.js";
import { readTombHeader } from "@opensesame/app-core/lib/vault/store-header.js";
import { withBodyWriteLockOrBare } from "@opensesame/app-core/lib/vault/vault-shared-locks.js";
import {
  maybeIndexedDatabases,
  openOwnedDatabase,
} from "@opensesame/app-core/ports.js";
import { z } from "zod";
import { canSyncFile, onBackupReturn, waitForPicker } from "./backup-access.js";
import { downloadBlob } from "./file-system.js";
import { protectVaultFiles } from "./install.js";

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
    let blocked = false;
    request.onblocked = () => {
      blocked = true;
      reject(new Error("Backup storage blocked"));
    };
    request.onsuccess = () => {
      if (blocked) request.result.close();
      else resolve(request.result);
    };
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

type StoredBinding = { handle: BackupHandle; sealed: string };

function rowBinding(key: string) {
  return atRestBinding(`idb.${BACKUP_FILE_DATABASE}.bindings`, key);
}

// A browser without durable storage can still sync while this tab is open.
const session = new Map<string, Binding>();
onBrowserResetting(() => session.clear());

// A native writable handle is accessible to every project on its origin.
export function rememberFile() {
  return (
    resolveDeploymentProfile(
      globalThis.location.origin,
      compiledSecurityProfile(),
    ) !== "shared_origin_demo"
  );
}

async function storageKey() {
  if (!rememberFile() || !maybeIndexedDatabases()) return;
  const device = await atRestReady();
  return device.durable ? device.key : undefined;
}

export const fileBindings = {
  async read(key: string): Promise<Binding | undefined> {
    if (browserResetting()) return;
    const device = await storageKey();
    if (!device) return session.get(key);
    const row = await transact<StoredBinding | undefined>("readonly", (store) =>
      store.get(key),
    );
    if (!row) return;
    const text = openAtRest(device, rowBinding(key), row.sealed);
    if (!text || row.handle?.kind !== "file" || !row.handle.queryPermission)
      throw new Error("Reconnect the backup file.");
    return { handle: row.handle, ...metadata.parse(JSON.parse(text)) };
  },
  async save(key: string, binding: Binding) {
    const device = await storageKey();
    if (browserResetting()) throw haltedWriteError();
    if (!device) {
      session.set(key, binding);
      return key;
    }
    const { handle, ...data } = binding;
    const sealed = sealAtRest(device, rowBinding(key), JSON.stringify(data));
    return transact("readwrite", (store) => store.put({ handle, sealed }, key));
  },
  async remove(key: string) {
    if (session.delete(key)) return;
    if (await storageKey())
      await transact("readwrite", (store) => store.delete(key));
  },
};

export function fileScope(vault: BackupSource) {
  return exportRefusal(vault) === null
    ? JSON.stringify([vault.tomb, vault.header?.createdAt])
    : null;
}

type State =
  "checking" | "off" | "synced" | "paused" | "changed" | "permission";
export function syncPaused(state: State) {
  return state === "paused" || state === "changed" || state === "permission";
}
export function syncLabel(state: State) {
  if (state === "permission") return "Resume sync";
  return syncPaused(state) ? "Choose file again" : "Sync to file";
}
type Operation = "refresh" | "resume" | "stop" | FileSystemFileHandle;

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

function storedVault(scope: string) {
  const vault = current(scope);
  const header = readTombHeader(vault.tomb);
  if (!header || fileScope({ ...vault, header }) !== scope)
    throw new Error("Vault changed");
  return { ...vault, header };
}

// The store may be replacing both the wrapping header and the sealed body.
// Capture one generation under its lock, then release before external I/O.
function capture(scope: string) {
  return withBodyWriteLockOrBare(current(scope).tomb, async () => {
    const vault = storedVault(scope);
    const { header } = vault;
    const seal = sealMark(vault.tomb);
    if (!seal) throw new Error("Vault changed");
    const file = offlineBackupFile(vault);
    const mark = await fingerprint(JSON.stringify([seal, header]));
    return { file, mark, revision: header.bodyRev ?? 0 };
  });
}

// Stop discards access. Only retain a receipt in this tab so an explicit
// re-selection can catch up edits made since stopping.
const stopped = new Map<string, Pick<Binding, "revision" | "digest">>();
onBrowserResetting(() => stopped.clear());

async function matchesSelection(
  handle: FileSystemFileHandle,
  key: string,
  revision: number,
  text: string,
) {
  const file = await handle.getFile();
  if (file.size === 0) return true;
  if (file.size > MAX_OFFLINE_BACKUP_BYTES || !file.text) return false;
  const existing = await file.text();
  if (!existing) return true;
  const receipt = stopped.get(key);
  if (
    receipt &&
    receipt.revision <= revision &&
    (await fingerprint(existing)) === receipt.digest
  )
    return true;
  // Shared origins forget the handle on reload. Compare every byte except
  // the envelope timestamp, which changes on each export.
  const stamp =
    /^ {2}"exportedAt": "\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z",$/m;
  return existing.replace(stamp, "") === text.replace(stamp, "");
}

/** Re-read the binding inside the cross-tab lock, including after Stop. */
async function update(
  scope: string,
  key: string,
  operation: Operation,
): Promise<State> {
  current(scope);
  if (operation === "stop") {
    const binding = await fileBindings.read(key).catch(() => undefined);
    await fileBindings.remove(key);
    if (binding && !browserResetting())
      stopped.set(key, { revision: binding.revision, digest: binding.digest });
    return "off";
  }
  const saved = operation === "refresh" || operation === "resume";
  const previous = saved ? await fileBindings.read(key) : undefined;
  const handle = saved ? previous?.handle : operation;
  if (!handle) return "off";
  if (!canSyncFile()) return "paused";
  if (previous) {
    current(scope);
    const problem = await checkFile(previous, operation === "resume");
    if (problem) return problem;
  }
  const { file, revision, mark } = await capture(scope);
  if (previous && previous.revision > revision) return "paused";
  if (previous?.mark === mark) return "synced";
  const { text } = file;
  const digest = await fingerprint(text);
  if (!previous && !(await matchesSelection(handle, key, revision, text)))
    return "changed";
  current(scope);
  if (!canSyncFile()) return "paused";
  await write(handle, text);
  // A lock during close cannot undo a committed write. Reconcile an existing
  // binding before checking the active vault, but never enroll after lock.
  if (!previous) current(scope);
  await fileBindings.save(key, { handle, mark, revision, digest });
  stopped.delete(key);
  current(scope);
  return "synced";
}

const listeners = new Set<() => void>();
let active: string | null = null;
let state: State = "off";
type LocalState = "saving" | "saved" | "session" | "unavailable";
let local: LocalState = "saving";
let generation = 0;

function refreshLocal(scope: string) {
  const turn = ++generation;
  function report(result: LocalState) {
    if (turn !== generation || active !== scope) return;
    local = result;
    for (const notify of listeners) notify();
  }
  if (kvDurability() === "memory") return report("session");
  if (!navigator.locks) return report("unavailable");
  report("saving");
  // Match Travel Mode’s lock order so a queued save reads the post-departure body.
  const save = () =>
    withBodyWriteLockOrBare(current(scope).tomb, async () => {
      return syncLocalCopy(storedVault(scope), () => current(scope));
    });
  void navigator.locks
    .request("opensesame.travel", save)
    .then((saved) => {
      report(saved ? "saved" : "session");
      if (saved) void protectVaultFiles();
    })
    .catch(() => report("unavailable"));
}
function publish(next: State) {
  state = next;
  for (const notify of listeners) notify();
}

export const backupFile = {
  subscribe(notify: () => void) {
    listeners.add(notify);
    return () => void listeners.delete(notify);
  },
  local: (scope: string) => (active === scope ? local : "saving"),
  state: (scope: string) => (active === scope ? state : "checking"),
  async run(scope: string, operation: Operation) {
    try {
      const key = await fingerprint(scope);
      return await navigator.locks.request("vault-backup-file", async () => {
        const result = await update(scope, key, operation);
        if (scope === active) {
          if (result === "synced" || operation === "stop") waitForPicker(false);
          publish(result);
        }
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
  publish("checking");
  let last = "";
  function refresh() {
    const vault = vaultStore.getSnapshot();
    if (fileScope(vault) !== scope || browserResetting()) return;
    const next = JSON.stringify([sealMark(vault.tomb), vault.header]);
    if (last === next) return;
    last = next;
    refreshLocal(scope);
    if (!canSyncFile()) {
      waitForPicker(true);
      publish(state === "checking" || state === "off" ? "off" : "paused");
      return;
    }
    if (state === "off") publish("checking");
    void backupFile.run(scope, "refresh");
  }
  refresh();
  const stop = vaultStore.subscribe(refresh);
  // Another tab may stop sync or the browser may change file access.
  const recheck = () => {
    last = "";
    refresh();
  };
  const stopChecking = onBackupReturn(recheck);
  return () => {
    stopChecking();
    stop();
    active = null;
  };
}

async function checkFile(previous: Binding, resume: boolean) {
  const { handle } = previous;
  if (handle.queryPermission) {
    const access = { mode: "readwrite" } as const;
    let permission = await handle.queryPermission(access);
    if (permission === "prompt" && handle.requestPermission) {
      if (!resume) return "permission";
      permission = await handle.requestPermission(access);
    }
    if (permission !== "granted") return "paused";
  }
  const file = await handle.getFile();
  if ((await fingerprint(await file.text())) !== previous.digest)
    return "changed";
  return null;
}
