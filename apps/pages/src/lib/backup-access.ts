import {
  compiledSecurityProfile,
  resolveDeploymentProfile,
} from "@opensesame/app-core/lib/deployment-profile.js";
import { maybeLocalStore } from "@opensesame/app-core/ports.js";
import { isFunction } from "@opensesame/os-domain";

// A picker can appear after a browser update or a site permission change.
// Never probe by opening it. That requires an explicit user gesture.
export function canSyncFile() {
  try {
    return (
      isFunction(globalThis.showSaveFilePicker) &&
      isFunction(navigator.locks?.request)
    );
  } catch {
    return false;
  }
}

export function onBackupReturn(refresh: () => void) {
  function visible() {
    if (document.visibilityState === "visible") refresh();
  }
  window.addEventListener("focus", refresh);
  window.addEventListener("pageshow", refresh);
  document.addEventListener("visibilitychange", visible);
  return () => {
    window.removeEventListener("focus", refresh);
    window.removeEventListener("pageshow", refresh);
    document.removeEventListener("visibilitychange", visible);
  };
}

// One device preference, with no vault identifier or file information.
const key = "opensesame.backup.awaiting-picker";
let waiting = false;
export function waitForPicker(value: boolean) {
  waiting = value;
  try {
    const store = maybeLocalStore();
    if (value) store?.setItem(key, "1");
    else store?.removeItem(key);
  } catch {
    // Still notice a change within this document.
  }
}

export function awaitingPicker() {
  try {
    return waiting || maybeLocalStore()?.getItem(key) === "1";
  } catch {
    return waiting;
  }
}

type PermissionCheck = (options: {
  mode: "readwrite";
}) => Promise<PermissionState>;
export type BackupHandle = FileSystemFileHandle & {
  requestPermission?: PermissionCheck;
  queryPermission?: PermissionCheck;
};

export async function chooseBackup() {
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
  if (!handle) return;
  if (
    handle.requestPermission &&
    (await handle.requestPermission({ mode: "readwrite" })) !== "granted"
  )
    return;
  return handle;
}

export async function fingerprint(value: string) {
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return Array.from(new Uint8Array(bytes), (n) =>
    n.toString(16).padStart(2, "0"),
  ).join("");
}

export async function checkFile(
  handle: BackupHandle,
  digest: string,
  resume: boolean,
) {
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
  if ((await fingerprint(await file.text())) !== digest) return "changed";
  return null;
}

export async function writeBackup(handle: FileSystemFileHandle, text: string) {
  const stream = await handle.createWritable();
  try {
    await stream.write(text);
    await stream.close();
  } catch (error) {
    await stream.abort().catch(() => undefined);
    throw error;
  }
}

// A native writable handle is accessible to every project on its origin.
export function rememberFile() {
  return (
    resolveDeploymentProfile(
      globalThis.location.origin,
      compiledSecurityProfile(),
    ) !== "shared_origin_demo"
  );
}
