import { type RefObject, useRef } from "react";
import { useLocation, useNavigate } from "react-router";
import {
  type BatchRun,
  batchNextPath,
  continueBatch,
  readBatchRun,
} from "./batch-add.js";

export type BatchAdd = Readonly<{
  /** The run this draft continues, or none when it is the first. */
  run: BatchRun | undefined;
  /** The second commit's handler; absent where there is no new draft. */
  start: (() => void) | undefined;
  /** Whether the submit under way was started by "Save and add another". */
  take: () => boolean;
  /** Open the next draft of the run, after `saved` was sealed. */
  next: (
    typeId: string,
    saved: { id: string; folderId: string | null },
  ) => void;
}>;

/**
 * "Save and add another" for one editor form. The key submits the form the
 * same way Save does, so validation and sealing stay one path; only where the
 * person lands afterwards differs.
 */
export function useBatchAdd(
  mode: "new" | "edit",
  form: RefObject<HTMLFormElement | null>,
): BatchAdd {
  const run = readBatchRun(useLocation().state);
  const navigate = useNavigate();
  const requested = useRef(false);
  return {
    run: mode === "new" ? run : undefined,
    start:
      mode === "new"
        ? () => {
            // A field the browser refuses stops the submit before onSubmit
            // runs, so the intent is only recorded for a submit that starts.
            const element = form.current;
            if (!element?.reportValidity()) return;
            requested.current = true;
            element.requestSubmit();
          }
        : undefined,
    take: () => {
      const another = mode === "new" && requested.current;
      requested.current = false;
      return another;
    },
    next: (typeId, saved) =>
      navigate(batchNextPath(typeId, saved.folderId), {
        state: {
          batch: continueBatch(run, saved.id),
        },
      }),
  };
}
