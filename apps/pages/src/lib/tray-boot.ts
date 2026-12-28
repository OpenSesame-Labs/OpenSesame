import { compositionStore } from "@opensesame/app-core/lib/capabilities/store.js";
import { subscribeContributions } from "@opensesame/app-core/lib/contributions.js";
import {
  installTrayNoticePersistence,
  restoreTrayNoticeHistory,
} from "@opensesame/app-core/lib/notice-tray-persist.js";
import {
  listNotices,
  removeStatusNotice,
} from "@opensesame/app-core/lib/notices.js";
import { TUTORIAL_PAUSE_NOTICE } from "@opensesame/app-core/lib/tutorial-queue-keys.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import {
  MINIMAL_CONFIRM_ID,
  dismissMinimalConfirm,
} from "../screens/setup/minimal-confirm.js";
import { FINE_POINTER_QUERY, NARROW_QUERY } from "./use-narrow.js";

function vaultUnlocked(): boolean {
  return vaultStore.getSnapshot().status === "unlocked";
}

/**
 * A restored Minimal confirm has the words and no act. One opened while
 * restore is still in flight already has its choices; leave that one up.
 */
function dismissRestoredMinimalConfirm(): void {
  const current = listNotices().find(
    (notice) => notice.id === MINIMAL_CONFIRM_ID,
  );
  if (!current || current.act || current.alt) return;
  dismissMinimalConfirm();
}

/** Hide queued-tour rows without dequeuing. The locked gate's Resume is inert. */
function suppressQueuedTutorialTrayRows(): void {
  for (const notice of [...listNotices()]) {
    if (!notice.id.startsWith("tutorial.queue.")) continue;
    removeStatusNotice(notice.id);
  }
}

function listenForDeviceForm(query: string, onChange: () => void): void {
  if (globalThis.window === undefined) return;
  let list: MediaQueryList | null = null;
  try {
    list = window.matchMedia?.(query) ?? null;
  } catch {
    list = null;
  }
  list?.addEventListener("change", onChange);
}

/** Seal tray history and restore it once the at-rest key is ready (ADR 0163). */
export function bootTrayNotices(): void {
  let publish:
    | typeof import("./tutorial-gate-options.js").publishTutorials
    | undefined;
  let loading = false;
  let restored = false;
  function refresh(): void {
    if (!vaultUnlocked()) {
      suppressQueuedTutorialTrayRows();
      return;
    }
    if (publish) {
      publish(restored);
      restored = false;
      return;
    }
    if (loading) return;
    loading = true;
    void import("./tutorial-gate-options.js")
      .then((module) => {
        publish = module.publishTutorials;
        module.subscribeConnectRoads(refresh);
        refresh(); // The vault may have locked during the import.
      })
      .catch(() => {
        loading = false; // Retry on the next change.
      });
  }
  installTrayNoticePersistence();
  void restoreTrayNoticeHistory().finally(() => {
    dismissRestoredMinimalConfirm();
    removeStatusNotice(TUTORIAL_PAUSE_NOTICE);
    restored = vaultUnlocked();
    refresh();
  });
  subscribeContributions(refresh);
  compositionStore.subscribe(refresh);
  vaultStore.subscribe(refresh);
  listenForDeviceForm(NARROW_QUERY, refresh);
  listenForDeviceForm(FINE_POINTER_QUERY, refresh);
}
