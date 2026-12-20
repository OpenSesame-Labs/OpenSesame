import { subscribeLocalBackupTarget } from "@opensesame/app-core/lib/backup-target-local.js";
import { persistenceProvided } from "@opensesame/app-core/lib/vault/password-history.js";
import { type VaultItem, passwordMethod } from "@opensesame/vault-core";
import { useSyncExternalStore } from "react";
import { Link } from "react-router";
import { IconCheck, IconShield, IconX } from "../../components/Icons.js";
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
}: {
  busy: boolean;
  label: string;
  closeTo: string;
  item: VaultItem;
}) {
  // A walkthrough may point at Save; it never presses it.
  const guideRef = useGuideTarget<HTMLButtonElement>("item.editor.save");
  const password = item.kind === "account" ? passwordMethod(item) : undefined;
  const pepperEmpty =
    password !== undefined && hasNoGeneratedPassword(password);
  return (
    <div className="editor__actions go-row">
      <button
        ref={guideRef}
        type="submit"
        className="go"
        disabled={busy}
        aria-busy={busy}
        aria-label={label}
        title={label}
        data-guide-pepper-recovery={pepperEmpty ? "save" : undefined}
      >
        <IconCheck size={18} />
      </button>
      <span className="go-verb" aria-hidden="true">
        {label}
      </span>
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

export function NoBackupNote() {
  const { guest } = useVault();
  const configured = useSyncExternalStore(
    noBackupNoteSeams.subscribe,
    readConfigured,
  );
  const drawn = noBackupNoteSeams.useBackupsDrawn();
  if (guest || configured) return null;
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
          onClick={(event) => {
            const form = event.currentTarget.form;
            if (!form) return;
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
