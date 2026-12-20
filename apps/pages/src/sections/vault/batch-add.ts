/**
 * Adding several items in a row.
 *
 * "Save and add another" seals the draft and opens a fresh one of the same
 * type in the same folder, so a run of entries is one keystroke each rather
 * than save, back, New item, pick the type, pick the folder. The run is
 * carried in the history entry's state, never in the link: a link may only
 * hold public prefill values, and the tally is the person's own.
 */
import type { useLocation } from "react-router";
import { z } from "zod";

const batchSavedSchema = z.object({ id: z.string(), name: z.string() });

const batchRunSchema = z.object({
  round: z.number().int().nonnegative(),
  saved: z.array(batchSavedSchema).readonly(),
});

/** The history entry's state, as far as a run is concerned. */
const batchStateSchema = z.object({ batch: batchRunSchema });

/** One sealed item of the run: enough to name it and open it again. */
export type BatchSaved = Readonly<z.infer<typeof batchSavedSchema>>;

/** The run so far, newest last. Each save adds one and opens a new round. */
export type BatchRun = Readonly<z.infer<typeof batchRunSchema>>;

const RECENT = 3;

/**
 * The run a history entry carries, or none when this draft starts one.
 * History state is input from outside this module (any navigation may set
 * it), so it is parsed here, at the boundary, before anything reads it.
 */
export function readBatchRun(
  state: ReturnType<typeof useLocation>["state"],
): BatchRun | undefined {
  const parsed = batchStateSchema.safeParse(state);
  return parsed.success ? parsed.data.batch : undefined;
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
