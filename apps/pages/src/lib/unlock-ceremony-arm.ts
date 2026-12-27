import {
  PART_MISSING,
  STALE_BUILD,
  isChunkLoadFailure,
} from "@opensesame/app-core/lib/chunk-load.js";
import { holdReload } from "@opensesame/app-core/lib/dirty-edit.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import { recoverStaleAsset } from "./stale-asset.js";
import { unlockCeremonyStore } from "./unlock-ceremony-store.js";

/** How long an attempt that opened nothing keeps an app update waiting. */
export const AFTER_ATTEMPT_MS = 120_000;

/** Ends the wait an attempt left behind, if one did. */
let endWait: (() => void) | null = null;

/** An attempt ended a moment ago without opening a vault. */
export function attemptJustEnded(): boolean {
  return endWait !== null;
}

function waitAfter(release: () => void): void {
  endWait?.();
  if (vaultStore.getSnapshot().status === "unlocked") {
    release();
    return;
  }
  const end = () => {
    clearTimeout(timer);
    if (endWait === end) endWait = null;
    release();
  };
  const timer = setTimeout(end, AFTER_ATTEMPT_MS);
  endWait = end;
}

/**
 * A file the unlock needs is gone from the server: an attempt can never end
 * well on this page. Say that, not the browser's words, and load it again.
 */
function outOfDate(): Error {
  void recoverStaleAsset(true);
  return new Error(STALE_BUILD);
}

/**
 * Hold the unlock gate before the vault store emits `unlocked` (lock-v5), and
 * an app update with it: opening a vault takes seconds on a slow device, and
 * a password a manager filled in silently is no unsaved edit to wait for. The
 * update waits a little longer than the attempt: a refusal has to be read, and
 * a code fetched. An open vault holds it off by itself.
 */
export async function withUnlockCeremony<T>(run: () => Promise<T>): Promise<T> {
  const release = holdReload();
  endWait?.();
  unlockCeremonyStore.begin();
  try {
    const result = await run();
    waitAfter(release);
    return result;
  } catch (caught) {
    unlockCeremonyStore.end();
    if (!isChunkLoadFailure(caught)) {
      waitAfter(release);
      throw caught;
    }
    release();
    throw navigator.onLine ? outOfDate() : new Error(PART_MISSING);
  }
}

export function cancelUnlockCeremony(): void {
  unlockCeremonyStore.end();
}
