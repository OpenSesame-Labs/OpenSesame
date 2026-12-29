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
