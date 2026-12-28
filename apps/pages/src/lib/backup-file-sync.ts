import {
  browserResetting,
  haltedWriteError,
  onBrowserResetting,
} from "@opensesame/app-core/lib/storage-halt.js";
import {
  type BackupSource,
  exportRefusal,
  offlineBackupFile,
} from "@opensesame/app-core/lib/vault/offline-backup-file.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import { sealMark } from "@opensesame/app-core/lib/vault/store-fresh.js";
import { readTombHeader } from "@opensesame/app-core/lib/vault/store-header.js";
import { withBodyWriteLockOrBare } from "@opensesame/app-core/lib/vault/vault-shared-locks.js";
import { isFunction } from "@opensesame/os-domain";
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

// A writable file handle belongs to this tab. Never put it in origin storage.
const session = new Map<string, Binding>();
onBrowserResetting(() => session.clear());

export const fileBindings = {
  async read(key: string) {
    return session.get(key);
  },
  async save(key: string, binding: Binding) {
    if (browserResetting()) throw haltedWriteError();
    session.set(key, binding);
    return key;
  },
  async remove(key: string) {
    session.delete(key);
  },
};

export function canSyncFile() {
  return isFunction(globalThis.showSaveFilePicker) && !!navigator.locks;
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
  // A lock during close cannot undo a committed write. Reconcile an existing
  // binding before checking the active vault, but never enroll after lock.
  if (!previous) current(scope);
  await fileBindings.save(key, { handle, mark, revision, digest });
  current(scope);
  return "synced";
}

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
  refresh();
  const stop = vaultStore.subscribe(refresh);
  return () => {
    stop();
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
