/**
 * A release that waited on an edit still lands.
 *
 * A reload locks an open vault, and erases one being tried without saving.
 * So a release waits until the vault is locked. A hidden tab may apply it
 * after its own delay, but never over a guest's vault. A visible tab is left
 * alone: reading is not idle. Locking saves a draft first when a release is
 * waiting, and so does the vault's own idle lock.
 */

import {
  forceSessionReload,
  subscribeWorkerStatus,
  updateIsOwed,
  workerStatus,
} from "@opensesame/app-core/lib/capabilities/worker-controller.js";
import {
  holdReload,
  saveDirtyDrafts,
} from "@opensesame/app-core/lib/dirty-edit.js";
import { subscribeNotices } from "@opensesame/app-core/lib/notices.js";
import { idleLockSeams } from "@opensesame/app-core/lib/vault/idle-lock.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import { useEffect, useSyncExternalStore } from "react";
import { useDirtyFormWatch } from "./dirty-forms.js";
import { syncShellUpdateNotice } from "./shell-update.js";
import { attemptJustEnded } from "./unlock-ceremony-arm.js";
import { unlockCeremonyStore } from "./unlock-ceremony-store.js";

/** How long a hidden tab may hold a release before the reload lands. */
export const HIDDEN_UPDATE_MS = 30_000;

/**
 * Lock, writing a draft first when a release is waiting. Sync when nothing
 * is waiting, so a lock that is not about to reload stays what it was.
 */
export function lockAfterDraft(store: { lock: () => void }): void {
  if (!updateIsOwed()) {
    store.lock();
    return;
  }
  void saveDirtyDrafts().finally(() => store.lock());
}

/**
 * The first step is done, and the person has gone to fetch their code or to
 * ask the people they trust.
 */
const awaitsCode = () => {
  const { awaitingSecondStep, trustedUnlock } = vaultStore.getSnapshot();
  return awaitingSecondStep === true || Boolean(trustedUnlock);
};

/** Hold a release while a vault is open here, or halfway to it. */
export function holdUpdateWhileOpen(): () => void {
  let release: (() => void) | null = null;
  const settle = () => {
    if (vaultStore.getSnapshot().status === "unlocked" || awaitsCode()) {
      release ??= holdReload();
      return;
    }
    release?.();
    release = null;
  };
  const stop = vaultStore.subscribe(settle);
  settle();
  return () => {
    stop();
    release?.();
    release = null;
  };
}

/** A release is waiting, and landing it out of sight would erase nothing. */
function mayUpdateUnseen(): boolean {
  return (
    document.visibilityState === "hidden" &&
    updateIsOwed() &&
    !awaitsCode() &&
    !unlockCeremonyStore.getSnapshot() &&
    !attemptJustEnded() &&
    vaultStore.getSnapshot().guest !== true
  );
}

export function installSessionReload(): () => void {
  const previous = idleLockSeams.beforeLock;
  idleLockSeams.beforeLock = () => (updateIsOwed() ? saveDirtyDrafts() : null);
  let timer: ReturnType<typeof setTimeout> | null = null;
  const clearTimer = () => {
    if (timer === null) return;
    clearTimeout(timer);
    timer = null;
  };
  const onVisibility = () => {
    clearTimer();
    if (!mayUpdateUnseen()) return;
    timer = setTimeout(() => {
      timer = null;
      if (!mayUpdateUnseen()) return;
      void saveDirtyDrafts().finally(() => forceSessionReload("idle"));
    }, HIDDEN_UPDATE_MS);
  };
  document.addEventListener("visibilitychange", onVisibility);
  return () => {
    idleLockSeams.beforeLock = previous;
    clearTimer();
    document.removeEventListener("visibilitychange", onVisibility);
  };
}

function useShellUpdateNotice(): void {
  const updateReady = useSyncExternalStore(
    subscribeWorkerStatus,
    () => workerStatus().updateReady,
    () => false,
  );
  useEffect(() => {
    syncShellUpdateNotice(updateReady);
  }, [updateReady]);
  // A restored tray row must not outlive the release that caused it.
  useEffect(() => {
    const dropStale = () => {
      if (!workerStatus().updateReady) syncShellUpdateNotice(false);
    };
    dropStale();
    return subscribeNotices(dropStale);
  }, []);
}

/**
 * Dirty forms, the waiting-release notice, and the lock / hidden-tab reload.
 * Call before any early return so the unlock screen is covered too.
 */
export function useSwUpdateHost(): void {
  useDirtyFormWatch();
  useShellUpdateNotice();
  useEffect(() => holdUpdateWhileOpen(), []);
  useEffect(() => installSessionReload(), []);
}
