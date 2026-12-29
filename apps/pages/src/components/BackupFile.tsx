import { subscribeItemSaves } from "@opensesame/app-core/lib/vault/item-writes.js";
import { persistenceProvided } from "@opensesame/app-core/lib/vault/password-history.js";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Link, useLocation, useMatch, useNavigate } from "react-router";
import {
  awaitingPicker,
  canSyncFile,
  onBackupReturn,
  waitForPicker,
} from "../lib/backup-access.js";
import {
  backupFile,
  fileScope,
  observeBackupFile,
  syncLabel,
  syncPaused,
} from "../lib/backup-file-sync.js";
import { keyboardIsIdle, landFocus } from "../lib/focus.js";
import { useModalFocus } from "../lib/modal-focus.js";
import { useNarrow } from "../lib/use-narrow.js";
import { useVault } from "../lib/vault/hooks.js";
import { FileStatus, LocalStatus, accessNotice } from "./BackupFileStatus.js";
import { FormCommit } from "./FormCommit.js";
import { RoadButton } from "./GateTools.js";
import { IconKey } from "./IconKey.js";
import {
  IconDownload,
  IconPause,
  IconRefresh,
  IconSettings,
  IconSkip,
  IconX,
} from "./Icons.js";

function useFileState(scope: string) {
  return useSyncExternalStore(backupFile.subscribe, () =>
    backupFile.state(scope),
  );
}

function useFileChoice(scope: string, dismiss?: () => void) {
  const [busy, setBusy] = useState(false);
  const syncButton = useRef<HTMLButtonElement>(null);
  const stopButton = useRef<HTMLButtonElement>(null);
  const handBack = useRef(false);
  useEffect(() => {
    if (busy || !handBack.current) return;
    handBack.current = false;
    if (keyboardIsIdle()) landFocus(syncButton.current ?? stopButton.current);
  }, [busy]);
  async function changeFile(stop: boolean) {
    setBusy(true);
    const outcome = stop
      ? await backupFile.run(scope, "stop")
      : backupFile.state(scope) === "permission"
        ? await backupFile.run(scope, "resume")
        : await backupFile.choose(scope);
    handBack.current = !dismiss || outcome !== "synced";
    setBusy(false);
    if (outcome === "synced") dismiss?.();
  }
  return { syncButton, stopButton, busy, changeFile };
}

function Options({ scope, dismiss }: { scope: string; dismiss?: () => void }) {
  const state = useFileState(scope);
  const [error, setError] = useState(false);
  const synced = state === "synced";
  const failed = syncPaused(state);
  const supported = useSyncExternalStore(onBackupReturn, canSyncFile);
  const { syncButton, stopButton, busy, changeFile } = useFileChoice(
    scope,
    dismiss,
  );
  const download = async () => {
    try {
      await backupFile.download(scope);
      setError(false);
      dismiss?.();
    } catch {
      setError(true);
    }
  };
  return (
    <>
      <div className="actions">
        <h3 className="sheet__grow">
          {failed
            ? "File sync paused"
            : synced
              ? "File sync is on"
              : "Back up this vault"}
        </h3>
        {dismiss && (
          <IconKey label="Dismiss backup reminder" onClick={dismiss}>
            <IconX size={16} />
          </IconKey>
        )}
      </div>
      <LocalStatus scope={scope} />
      <FileStatus state={state} reminder={!!dismiss} />
      {!dismiss && <p>Download a one-time encrypted copy to import later.</p>}
      {error && <p>Download failed. Try exporting from the vault.</p>}
      {supported && !synced && (
        <FormCommit
          buttonRef={syncButton}
          label={syncLabel(state)}
          icon={<IconRefresh size={18} />}
          busy={busy}
          disabled={busy || state === "checking"}
          onClick={() => void changeFile(false)}
        />
      )}
      {(synced || failed) && (
        <div className="actions">
          <IconKey
            label="Stop sync"
            keyRef={stopButton}
            disabled={busy}
            onClick={() => void changeFile(true)}
          >
            <IconPause size={18} />
          </IconKey>
          <span className="go-verb" aria-hidden="true">
            Stop sync
          </span>
        </div>
      )}
      <div className="actions">
        <IconKey
          label="Download encrypted copy"
          disabled={busy}
          onClick={download}
        >
          <IconDownload size={18} />
        </IconKey>
        <span className="go-verb" aria-hidden="true">
          Download encrypted copy
        </span>
      </div>
      <div className="actions">
        {dismiss && (
          <Link
            to="/settings/integrations#integration-backups"
            onClick={dismiss}
          >
            Other backup options
          </Link>
        )}
      </div>
    </>
  );
}

export function BackupFileSettings() {
  const scope = fileScope(useVault());
  return scope ? (
    <div className="notice-card">
      <Options key={scope} scope={scope} />
    </div>
  ) : null;
}

function offerFileSync() {
  return canSyncFile() && awaitingPicker() && !persistenceProvided();
}

function Reminder({ scope, tomb }: { scope: string; tomb: string }) {
  const state = useFileState(scope);
  const location = useLocation();
  const narrow = useNarrow();
  const creating = useMatch("/vault/new/*");
  const editing = useMatch("/vault/:id/edit");
  const inEditor = !!creating || !!editing;
  const [saved, setSaved] = useState(false);
  const [hidden, setHidden] = useState(false);
  useEffect(() => observeBackupFile(scope), [scope]);
  // Retire the previous reminder on entry. A save may commit before the
  // router leaves the editor, so keep that notification for the item view.
  useEffect(() => {
    if (inEditor) setSaved(false);
  }, [inEditor]);
  useEffect(
    () =>
      subscribeItemSaves((savedTomb) => {
        if (tomb !== savedTomb) return;
        setSaved(!persistenceProvided());
        setHidden(false);
      }),
    [tomb],
  );
  useEffect(() => {
    if (state === "synced") {
      setSaved(false);
      setHidden(false);
    }
  }, [state]);
  const failed = syncPaused(state);
  const upgrade = state === "off" && offerFileSync();
  const before = useRef<Element | null>(null);
  const closed =
    inEditor ||
    location.pathname === "/settings/integrations" ||
    (hidden && !upgrade) ||
    (!upgrade && !failed && (!saved || state !== "off"));
  useEffect(() => {
    if (!closed) return;
    if (keyboardIsIdle()) landFocus(before.current);
    before.current = null;
  }, [closed]);
  if (closed) return null;
  const remember = (event: React.FocusEvent<HTMLElement>) => {
    const from = event.relatedTarget;
    if (from instanceof Element && !event.currentTarget.contains(from))
      before.current = from;
  };
  const dismiss = () => {
    if (upgrade) waitForPicker(false);
    setHidden(true);
    setSaved(false);
  };
  const choices = (
    <>
      {upgrade && (
        <p>
          Your browser can now update an encrypted file on this device. Choose a
          new file to keep a backup if you clear site data.
        </p>
      )}
      <Options scope={scope} dismiss={dismiss} />
    </>
  );
  if (narrow)
    return (
      <details
        className="backup-reminder"
        aria-label="Vault backup"
        onFocusCapture={remember}
      >
        <summary>
          {failed
            ? "File sync paused"
            : upgrade
              ? "File backup now available"
              : "Back up your vault"}
        </summary>
        <div className="notice-card">{choices}</div>
      </details>
    );
  return (
    <output className="backup-reminder" aria-live="polite">
      <article
        className="notice-card backup-reminder__options"
        aria-label="Vault backup"
        onFocusCapture={remember}
      >
        {choices}
      </article>
    </output>
  );
}

export function BackupReminder() {
  const vault = useVault();
  const scope = fileScope(vault);
  return scope ? (
    <Reminder tomb={vault.tomb} key={scope} scope={scope} />
  ) : null;
}

function useBackupSetup(done: () => void) {
  const scope = fileScope(useVault());
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const supported = useSyncExternalStore(onBackupReturn, canSyncFile);
  async function choose() {
    if (!scope || busy) return;
    setBusy(true);
    const outcome = await backupFile.choose(scope);
    if (outcome === "synced") {
      done();
      return;
    }
    setBusy(false);
    setMessage(
      outcome === "changed"
        ? "That file already has data. Choose a new file to keep both copies."
        : outcome === "cancelled"
          ? "File access wasn’t granted. Try again or choose another option."
          : "File sync couldn’t start. Check write access or choose another option.",
    );
  }

  async function download() {
    if (!scope || busy) return;
    setBusy(true);
    try {
      await backupFile.download(scope);
      done();
    } catch {
      setBusy(false);
      setMessage("Download failed. Try again or choose another option.");
    }
  }

  return { busy, message, scope, supported, choose, download };
}

export function BackupSetup({ done }: { done: () => void }) {
  const { busy, message, scope, supported, choose, download } =
    useBackupSetup(done);
  const navigate = useNavigate();
  const card = useRef<HTMLDivElement>(null);
  const initial = useRef<HTMLHeadingElement>(null);
  useModalFocus(true, card, initial, () => {});
  useEffect(() => {
    if (!busy) landFocus(card.current?.querySelector("button") ?? null);
  }, [busy]);
  return (
    <div className="sheet-layer">
      <div className="scrim" aria-hidden="true" />
      <div
        className="sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="backup-title"
        ref={card}
      >
        <div className="sheet__body">
          <header className="door__hero">
            <h2 ref={initial} tabIndex={-1} id="backup-title">
              Back up your vault
            </h2>
            <p className="door__lede">
              Keep a separate backup so you can restore your vault if you clear
              site data.
            </p>
          </header>
          {scope && <LocalStatus scope={scope} />}
          <output>
            {busy
              ? "Waiting for file access and the first backup…"
              : message ||
                (!scope ? "This vault can’t be exported yet." : null)}
          </output>
          {supported && <p>{accessNotice()}</p>}
          <fieldset
            className="capset__roads"
            aria-label="Backup options"
            disabled={busy}
          >
            {scope && supported && (
              <RoadButton
                className="road road--lead"
                name="Sync to file"
                descriptionId="sync-file"
                description="Update a dedicated encrypted file after each change"
                onClick={choose}
                icon={<IconRefresh size={20} />}
              />
            )}
            {scope && (
              <RoadButton
                className={supported ? "road" : "road road--lead"}
                name="Download encrypted copy"
                descriptionId="once-file"
                description="Save a new copy after each change"
                onClick={download}
                icon={<IconDownload size={20} />}
              />
            )}
            <RoadButton
              className="road"
              name="Other backup options"
              descriptionId="other-file"
              description="Choose a backup service in Settings"
              onClick={() => {
                navigate("/settings/integrations#integration-backups");
                done();
              }}
              icon={<IconSettings size={20} />}
            />
          </fieldset>
          <button
            type="button"
            className="icon-btn"
            disabled={busy}
            onClick={done}
            aria-label="Skip external backup"
            title="Skip external backup"
          >
            <IconSkip size={17} />
          </button>
        </div>
      </div>
    </div>
  );
}
