import { subscribeLocalBackupTarget } from "@opensesame/app-core/lib/backup-target-local.js";
import { persistenceProvided } from "@opensesame/app-core/lib/vault/password-history.js";
import { type VaultItem, passwordMethod } from "@opensesame/vault-core";
import {
  type RefObject,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Link, useLocation, useNavigate } from "react-router";
import { z } from "zod";
import { ActionKey } from "../../components/ActionKey.js";
import {
  IconCheck,
  IconPlus,
  IconShield,
  IconX,
} from "../../components/Icons.js";
import { backupFile, fileScope } from "../../lib/backup-file-sync.js";
import { useVault } from "../../lib/vault/hooks.js";
import { useGuideTarget } from "../../tutorial/registry/react.jsx";
import { useIntegrationsDrawn } from "../settings/use-integrations-drawn.js";
import { hasNoGeneratedPassword } from "./account-secrets.js";

/**
 * Render after all fields so keyboard and visual order agree. The save is the
 * shared \`.go\` square with its verb beside it, so the row that ends the
 * editor names what it does instead of being two bare glyphs on a line.
 */
export function EditorActions({
  busy,
  label,
  closeTo,
  item,
  onAnother,
}: {
  busy: boolean;
  label: string;
  closeTo: string;
  item: VaultItem;
  /**
   * A new draft offers a second commit: seal this one and open a fresh draft
   * of the same type in the same folder, for adding several in a row.
   */
  onAnother?: () => void;
}) {
  // A walkthrough may point at Save; it never presses it.
  const guideRef = useGuideTarget<HTMLButtonElement>("item.editor.save");
  const password = item.kind === "account" ? passwordMethod(item) : undefined;
  const pepperEmpty =
    password !== undefined && hasNoGeneratedPassword(password);
  return (
    <div className="editor__actions go-row">
      <ActionKey
        ref={guideRef}
        type="submit"
        disabled={busy}
        aria-busy={busy}
        aria-label={label}
        data-guide-pepper-recovery={pepperEmpty ? "save" : undefined}
      >
        <IconCheck size={18} />
      </ActionKey>
      {onAnother ? (
        <button
          type="button"
          className="icon-btn"
          disabled={busy}
          onClick={onAnother}
          aria-label="Save and add another"
          title="Save and add another: a fresh one of this type, in this folder"
        >
          <IconPlus size={17} />
        </button>
      ) : null}
      <Link
        data-pane-close={busy ? undefined : ""}
        className="icon-btn"
        aria-label="Cancel"
        title="Cancel"
        to={closeTo}
      >
        <IconX size={17} />
      </Link>
    </div>
  );
}

/**
 * Where the editor goes after this save, if the note asked: read once, so a
 * later plain Save goes to the item as usual.
 */
export function takeSaveThen(form: HTMLFormElement | null): string | null {
  const then = form?.dataset.afterSave ?? null;
  if (form) delete form.dataset.afterSave;
  return then;
}

const SAVE_THEN_BACKUP = "Save, then set up a backup";

export const BACKUP_SETTINGS_TO = "/settings/integrations#integration-backups";

export const noBackupNoteSeams = {
  backupConfigured: persistenceProvided,
  subscribe: subscribeLocalBackupTarget,
  /** Whether this device draws the backups section a link could open. */
  useBackupsDrawn: (): boolean =>
    useIntegrationsDrawn().some(
      ({ integration }) => integration.id === "backups",
    ),
};

function readConfigured(): boolean {
  try {
    return noBackupNoteSeams.backupConfigured();
  } catch {
    return false;
  }
}

/**
 * The warning on a new item while nothing keeps a copy of the vault: no
 * backup target is enabled and no history remote is bound. It stands on the
 * form, beside the save, because that is the moment the person decides to
 * put something here; the tray's storage notice speaks only once an item is
 * already sealed.
 *
 * "Configured" is the question the backup sync itself asks
 * (`persistenceProvided`), so a backup the person just enabled in Settings
 * withdraws the note at once. Whether that backup is healthy is the tray
 * notice's concern, not this one's. A guest vault is ephemeral by design and
 * is never warned about, the same rule the tray notice keeps.
 */
export function NoBackupNote({ busy = false }: { busy?: boolean }) {
  const vault = useVault();
  const scope = fileScope(vault);
  const synced = useSyncExternalStore(
    backupFile.subscribe,
    () => scope !== null && backupFile.state(scope) === "synced",
  );
  const configured = useSyncExternalStore(
    noBackupNoteSeams.subscribe,
    readConfigured,
  );
  const drawn = noBackupNoteSeams.useBackupsDrawn();
  if (vault.guest || configured || synced) return null;
  return (
    <output className="note note--warn" data-testid="no-backup-note">
      <span>
        <strong>No backup is set up.</strong> This item will be kept only in
        this browser. If this site's data is cleared or this device is lost, it
        is gone forever, with no way to recover it.{" "}
        {drawn
          ? "Save it, then set up a backup to keep a copy."
          : "Export an encrypted copy of the vault to keep it safe."}
      </span>
      {drawn ? (
        // Not a link: leaving the editor would drop the unsaved draft it
        // warns about, so it submits the form, which opens Backups once saved.
        <button
          type="button"
          className="icon-btn"
          disabled={busy}
          aria-busy={busy}
          onClick={(event) => {
            const form = event.currentTarget.form;
            // Record where to go only for a submit that will run: a field the
            // browser rejects stops it, and a stale target would hijack the
            // next plain Save.
            if (!form || busy || !form.reportValidity()) return;
            form.dataset.afterSave = BACKUP_SETTINGS_TO;
            form.requestSubmit();
          }}
          aria-label={SAVE_THEN_BACKUP}
          title={SAVE_THEN_BACKUP}
        >
          <IconShield size={17} />
        </button>
      ) : null}
    </output>
  );
}

/**
 * Adding several items in a row.
 *
 * "Save and add another" seals the draft and opens a fresh one of the same
 * type in the same folder, so a run of entries is one keystroke each rather
 * than save, back, New item, pick the type, pick the folder. The run is
 * carried in the history entry's state, never in the link: a link may only
 * hold public prefill values, and the tally is the person's own.
 *
 * History state is browser storage the vault does not seal (a browser may
 * keep it for session restore), so it carries item ids only, which every
 * `/vault/<id>` link already puts there. Names are read from the open vault
 * when the tally is drawn, never written into history (ADR 0149).
 */

const batchRunSchema = z.object({
  round: z.number().int().nonnegative(),
  saved: z.array(z.string()).readonly(),
});

/** The history entry's state, as far as a run is concerned. */
const batchStateSchema = z.object({ batch: batchRunSchema });

/** The run so far: the ids of the items it sealed, newest last. */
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
  savedId: string,
): BatchRun {
  return {
    round: (run?.round ?? 0) + 1,
    saved: [...(run?.saved ?? []), savedId],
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

/** The newest few ids of the run, newest first, for the tally line. */
export function recentBatchIds(run: BatchRun): readonly string[] {
  return run.saved.slice(-RECENT).reverse();
}

/**
 * Leave the form after `saved` was sealed: to `then` when the save was asked
 * to lead somewhere, to the run's next draft when it was "Save and add
 * another", otherwise to the item itself.
 */
type LandSave = (
  typeId: string,
  saved: { id: string; folderId: string | null; passwordUpdated?: true },
  then: string | null,
  itemPath: string,
) => void;

export type BatchAdd = Readonly<{
  /** The run this draft continues, or none when it is the first. */
  run: BatchRun | undefined;
  /** The second commit's handler; absent where there is no new draft. */
  start: (() => void) | undefined;
  /** A submit starts here. What it returns lands the save once it is sealed. */
  begin: () => LandSave;
}>;

/**
 * "Save and add another" for one editor form. The key submits the form the
 * same way Save does, so validation and sealing stay one path; only where the
 * person lands afterwards differs.
 */
export function useBatchAdd(
  mode: "new" | "edit",
  form: RefObject<HTMLFormElement | null>,
  renew: () => void,
): BatchAdd {
  const run = readBatchRun(useLocation().state);
  const navigate = useNavigate();
  const requested = useRef(false);
  const beginLanding = useSaveLanding(renew);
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
    begin: () => {
      const another = mode === "new" && requested.current;
      requested.current = false;
      const land = beginLanding();
      return (typeId, saved, then, itemPath) =>
        land(() => {
          if (another && then === null) {
            navigate(batchNextPath(typeId, saved.folderId), {
              state: { batch: continueBatch(run, saved.id) },
            });
          } else if (then !== null) navigate(then);
          else
            navigate(itemPath, {
              state: { saved: true, passwordUpdated: saved.passwordUpdated },
            });
        });
    },
  };
}

/**
 * Where a save lands, when the person may have moved while it ran.
 *
 * A sealed draft keeps its item's id, so a form still holding it would write
 * the next item over the one just saved. "New item" pressed around a save can
 * leave that form in place, because the address it leads to is the one already
 * open; the form is then renewed. And a save follows through to its own
 * destination only from the page it was pressed on: a person who has gone
 * elsewhere meanwhile is not pulled back.
 */
function useSaveLanding(renew: () => void): () => (follow: () => void) => void {
  const { key } = useLocation();
  const here = useRef<string | null>(key);
  const [sealedAt, setSealedAt] = useState<string | null>(null);
  useLayoutEffect(() => {
    here.current = key;
    return () => {
      here.current = null;
    };
  }, [key]);
  useLayoutEffect(() => {
    if (sealedAt !== null && sealedAt !== key) renew();
  }, [sealedAt, key, renew]);
  return () => {
    const from = here.current;
    return (follow) => {
      setSealedAt(from);
      if (here.current === from) follow();
    };
  };
}

/** The run's last few items still in the vault, newest first, by name. */
function recentSaved(run: BatchRun, items: readonly VaultItem[]) {
  return recentBatchIds(run).flatMap((id) => {
    const item = items.find((candidate) => candidate.id === id);
    return item ? [{ id, name: item.name }] : [];
  });
}

/**
 * The tally of a run of "Save and add another": what was just sealed, so a
 * person adding several in a row sees each one land without leaving the
 * form, and can open any of the last few. Names come from the open vault;
 * the run itself holds ids only. Polite, so a screen reader hears the save
 * once without losing its place in the fresh draft.
 */
export function BatchAddNote({
  run,
  items,
}: {
  run: BatchRun | undefined;
  items: readonly VaultItem[];
}) {
  if (!run || run.saved.length === 0) return null;
  const [latest, ...earlier] = recentSaved(run, items);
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
