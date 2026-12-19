import { Link } from "react-router";
import { type BatchRun, recentBatchNames } from "./batch-add.js";

/**
 * The tally of a run of "Save and add another": what was just sealed, so a
 * person adding several in a row sees each one land without leaving the
 * form, and can open any of the last few. Polite, so a screen reader hears
 * the save once without losing its place in the fresh draft.
 */
export function BatchAddNote({ run }: { run: BatchRun | undefined }) {
  if (!run || run.saved.length === 0) return null;
  const [latest, ...earlier] = recentBatchNames(run);
  if (!latest) return null;
  const count = run.saved.length;
  return (
    <output className="editor__batch hint" aria-live="polite">
      <span>
        Saved <Link to={`/vault/${latest.id}`}>{latest.name}</Link>.{" "}
        {count === 1 ? "1 added" : `${count} added`} in this run.
      </span>
      {earlier.length > 0 ? (
        <span className="editor__batch-earlier">
          {" "}
          Before that:{" "}
          {earlier.map((entry, index) => (
            <span key={entry.id}>
              {index > 0 ? ", " : null}
              <Link to={`/vault/${entry.id}`}>{entry.name}</Link>
            </span>
          ))}
          .
        </span>
      ) : null}
    </output>
  );
}
