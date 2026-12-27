/**
 * A lazy chunk this page named did not arrive.
 *
 * With nothing open, the page loads again once: a deploy has most likely
 * replaced its files. With a vault open, an unlock under way or something half
 * typed, that would lock the vault, or erase a temporary one, over one missing
 * part. So the part waits where it was going to appear, says so there and in
 * the tray, and tries again when the connection returns or the person asks.
 *
 * The listener stays in the entry. The controller that reloads is loaded when
 * the failure happens; if that chunk is missing too, the same session shot
 * reloads without it.
 */

import {
  PART_MISSING,
  STALE_BUILD,
  STALE_WHILE_GUEST,
  STALE_WHILE_OPEN,
  isChunkLoadFailure,
} from "@opensesame/app-core/lib/chunk-load.js";
import { reloadIsHeld } from "@opensesame/app-core/lib/dirty-edit.js";
import {
  dismissNotice,
  setStatusNotice,
} from "@opensesame/app-core/lib/notices.js";
import { staleAssetReload } from "@opensesame/app-core/lib/stale-asset-reload.js";
import { lazy as reactLazy, useSyncExternalStore } from "react";

const NOTICE = "shell:stale-asset";
let pending: Promise<boolean> | null = null;
/** The page is on its way out: nothing more to say or to try. */
let leaving = false;

type Attempt = { asked: Promise<void>; ask: () => void };
/** Every part that is missing waits for the same next attempt. */
let next: Attempt | null = null;

function nextAttempt(): Attempt {
  if (next) return next;
  let done = () => {};
  const asked = new Promise<void>((resolve) => {
    done = resolve;
  });
  const ask = () => {
    window.removeEventListener("online", ask);
    next = null;
    dropNotice();
    done();
  };
  window.addEventListener("online", ask);
  next = { asked, ask };
  return next;
}

type Said = { title: string; body: string; label: string; act: () => void };
let said: Said | null = null;
/** How many places on the page are standing empty for a missing file. */
let waiting = 0;
const listeners = new Set<() => void>();

function tell(): void {
  for (const listener of listeners) listener();
}

function setSaid(next: Said | null): void {
  said = next;
  tell();
}

/** What is wrong and what to press, for the place where the part belongs. */
export function useMissingPart(): Said | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => (waiting > 0 ? said : null),
  );
}

async function outOfDate(): Promise<Said> {
  const words = { title: "Out of date", label: "Reload" };
  try {
    const [{ workerControllerSeams }, { vaultStore }] = await Promise.all([
      import("@opensesame/app-core/lib/capabilities/worker-controller.js"),
      import("@opensesame/app-core/lib/vault/store.js"),
    ]);
    const { guest, status } = vaultStore.getSnapshot();
    const open = guest ? STALE_WHILE_GUEST : STALE_WHILE_OPEN;
    return {
      ...words,
      body: status === "unlocked" ? open : STALE_BUILD,
      act: () => workerControllerSeams.reload(),
    };
  } catch {
    // Those files are missing too. The page can still say it and act.
    return { ...words, body: STALE_BUILD, act: () => location.reload() };
  }
}

/** `again`: the same part has already failed once with a connection. */
async function showStaleNotice(again: boolean): Promise<void> {
  const waits = reloadIsHeld() && !again;
  const next: Said = waits
    ? {
        title: "Not all here",
        body: PART_MISSING,
        label: "Try again",
        act: () => nextAttempt().ask(),
      }
    : await outOfDate();
  setSaid(next);
  setStatusNotice({
    id: NOTICE,
    tone: waits ? "warn" : "err",
    title: next.title,
    body: next.body,
    retry: next.act,
    retryLabel: next.label,
  });
}

function dropNotice(): void {
  setSaid(null);
  dismissNotice(NOTICE);
}

function fallbackReload(): boolean {
  if (reloadIsHeld() || staleAssetReload.already()) return false;
  if (!staleAssetReload.mark()) return false;
  location.reload();
  return true;
}

async function run(again: boolean): Promise<boolean> {
  try {
    const { reloadForStaleAsset } = await import(
      "@opensesame/app-core/lib/capabilities/worker-controller.js"
    );
    leaving = await reloadForStaleAsset();
  } catch {
    leaving = fallbackReload();
  }
  if (!leaving) await showStaleNotice(again);
  return leaving;
}

/**
 * Reload once for a missing chunk, if nothing here would be lost by it.
 * Otherwise say so and return false.
 */
export function recoverStaleAsset(again = false): Promise<boolean> {
  if (leaving) return Promise.resolve(true);
  if (pending) return pending;
  pending = run(again).finally(() => {
    pending = null;
  });
  return pending;
}

/** Load a part of the page, waiting where it belongs until it can be fetched. */
export async function loadPart<T>(part: () => Promise<T>): Promise<T> {
  let failed = 0;
  for (;;) {
    try {
      return await part();
    } catch (caught) {
      if (!isChunkLoadFailure(caught)) throw caught;
      const attempt = nextAttempt();
      const again = failed > 0 && navigator.onLine;
      failed += 1;
      waiting += 1;
      tell();
      if (await recoverStaleAsset(again)) return new Promise(() => {});
      await attempt.asked;
      waiting -= 1;
      tell();
    }
  }
}

/** React's `lazy`, for a part that may have to wait for its file. */
export const lazy: typeof reactLazy = (part) => reactLazy(() => loadPart(part));

/** `vite:preloadError` and a chunk rejection, once per document. */
export function installStaleAssetReload(): void {
  // Also fires for a part fetched ahead of need. With something open here,
  // only a part somebody is waiting for is worth a word, and it says its own.
  window.addEventListener("vite:preloadError", () => {
    if (!reloadIsHeld()) void recoverStaleAsset();
  });
  window.addEventListener("unhandledrejection", (event) => {
    if (!isChunkLoadFailure(event.reason)) return;
    event.preventDefault();
    void recoverStaleAsset();
  });
}
