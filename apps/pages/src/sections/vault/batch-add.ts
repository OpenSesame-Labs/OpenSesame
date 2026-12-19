/**
 * Adding several items in a row.
 *
 * "Save and add another" seals the draft and opens a fresh one of the same
 * type in the same folder, so a run of entries is one keystroke each rather
 * than save, back, New item, pick the type, pick the folder. The run is
 * carried in the history entry's state, never in the link: a link may only
 * hold public prefill values, and the tally is the person's own.
 */

/** One sealed item of the run: enough to name it and open it again. */
export type BatchSaved = Readonly<{ id: string; name: string }>;

/** The run so far, newest last. Each save adds one and opens a new round. */
export type BatchRun = Readonly<{
  round: number;
  saved: readonly BatchSaved[];
}>;

const RECENT = 3;

function isSaved(value: unknown): value is BatchSaved {
  if (typeof value !== "object" || value === null) return false;
  const entry = value as Record<string, unknown>;
  return typeof entry.id === "string" && typeof entry.name === "string";
}

/** The run a history entry carries, or none when this draft starts one. */
export function readBatchRun(state: unknown): BatchRun | undefined {
  if (typeof state !== "object" || state === null) return undefined;
  const batch = (state as { batch?: unknown }).batch;
  if (typeof batch !== "object" || batch === null) return undefined;
  const { round, saved } = batch as { round?: unknown; saved?: unknown };
  if (typeof round !== "number" || !Array.isArray(saved)) return undefined;
  if (!saved.every(isSaved)) return undefined;
  return { round, saved };
}

/** The run after one more save. */
export function continueBatch(
  run: BatchRun | undefined,
  saved: BatchSaved,
): BatchRun {
  return {
    round: (run?.round ?? 0) + 1,
    saved: [...(run?.saved ?? []), saved],
  };
}

/**
 * Where the next draft of the run opens: this type, in the folder the last
 * item went to. The folder is the one public prefill the link may carry.
 */
export function batchNextPath(typeId: string, folderId: string | null): string {
  const base = `/vault/new/${encodeURIComponent(typeId)}`;
  return folderId
    ? `${base}?${new URLSearchParams({ folder: folderId })}`
    : base;
}

/** The newest few names of the run, newest first, for the tally line. */
export function recentBatchNames(run: BatchRun): readonly BatchSaved[] {
  return run.saved.slice(-RECENT).reverse();
}
