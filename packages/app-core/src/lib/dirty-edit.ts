/**
 * In-progress edits on this page.
 *
 * A service-worker release change reloads the document. That reload is held
 * while any edit is unsaved, and a forced reload (lock, idle, a chunk that
 * no longer exists) asks each registered saver to persist what it can first.
 * A saver that cannot finish is skipped: the reload still happens.
 */

export type DraftSaver = () =>
  | Promise<boolean | undefined>
  | boolean
  | undefined;

type Hold = { id: string };

const holds = new Map<string, Hold>();
/** Reasons to put off an update's reload that are not an unsaved edit. */
const reloadHolds = new Set<symbol>();
const savers = new Map<string, DraftSaver>();
const listeners = new Set<() => void>();
const saverListeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

function emitSavers(): void {
  for (const listener of saverListeners) listener();
}

/** The page has something the person has not saved. */
export function anyDirtyEdit(): boolean {
  return holds.size > 0;
}

/** An automatic update has to wait: an unsaved edit, or somebody asked it to. */
export function reloadIsHeld(): boolean {
  return anyDirtyEdit() || reloadHolds.size > 0;
}

/**
 * Put off an update's reload without claiming that anything is unsaved: tours
 * and drafts go on as usual. The returned function lets it happen.
 */
export function holdReload(): () => void {
  const hold = Symbol("reload hold");
  reloadHolds.add(hold);
  return () => {
    if (reloadHolds.delete(hold)) emit();
  };
}

/** A saver is registered, whether or not its editor is dirty right now. */
export function hasDraftSaver(): boolean {
  return savers.size > 0;
}

/**
 * Mark `id` unsaved. The returned function clears it. Calling it twice, or
 * holding the same id again, is safe: the latest hold wins.
 */
export function holdDirtyEdit(id: string): () => void {
  const hold: Hold = { id };
  holds.set(id, hold);
  emit();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    if (holds.get(id) === hold) {
      holds.delete(id);
      emit();
    }
  };
}

/** Replace the saver for `id`. Absent means this editor cannot persist quietly. */
export function registerDraftSaver(id: string, save: DraftSaver): () => void {
  const hadSaver = hasDraftSaver();
  savers.set(id, save);
  if (!hadSaver) emitSavers();
  return () => {
    if (savers.get(id) !== save) return;
    savers.delete(id);
    if (!hasDraftSaver()) emitSavers();
  };
}

export function subscribeDraftSavers(listener: () => void): () => void {
  saverListeners.add(listener);
  return () => saverListeners.delete(listener);
}

export function subscribeDirtyEdit(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** How long a lock or a reload waits for a draft before it goes ahead. */
export const DRAFT_SAVE_MS = 3_000;

/**
 * Ask every saver to persist. One failure does not skip the others, and does
 * not throw: the caller is about to lock or reload either way. Nor does a slow
 * one hold it up: a saver may be waiting on a server, and a vault asked to
 * lock must lock.
 */
export async function saveDirtyDrafts(): Promise<void> {
  const jobs = [...savers.values()];
  let timer: ReturnType<typeof setTimeout> | undefined;
  const enough = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, DRAFT_SAVE_MS);
  });
  const saved = Promise.all(
    jobs.map(async (save) => {
      try {
        await save();
      } catch {
        // Not feasible. The reload that asked still proceeds.
      }
    }),
  );
  await Promise.race([saved, enough]);
  clearTimeout(timer);
}

/** Test seam: forget every hold and saver. */
export function resetDirtyEdits(): void {
  holds.clear();
  reloadHolds.clear();
  savers.clear();
  emit();
  emitSavers();
}
