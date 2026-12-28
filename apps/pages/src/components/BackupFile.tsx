import { subscribeItemSaves } from "@opensesame/app-core/lib/vault/item-writes.js";
import { persistenceProvided } from "@opensesame/app-core/lib/vault/password-history.js";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Link, useLocation, useMatch, useNavigate } from "react-router";
import {
  backupFile,
  canSyncFile,
  fileScope,
  observeBackupFile,
  rememberFile,
} from "../lib/backup-file-sync.js";
import { keyboardIsIdle, landFocus } from "../lib/focus.js";
import { useModalFocus } from "../lib/modal-focus.js";
import { useNarrow } from "../lib/use-narrow.js";
import { useVault } from "../lib/vault/hooks.js";
import { FormCommit } from "./FormCommit.js";
import { RoadButton } from "./GateTools.js";
import { IconKey } from "./IconKey.js";
import {
  IconDownload,
  IconPause,
  IconRefresh,
  IconSettings,
  IconX,
} from "./Icons.js";

function useFileState(scope: string) {
  return useSyncExternalStore(backupFile.subscribe, () =>
    backupFile.state(scope),
  );
}

const sessionNotice =
  "On this site, reconnect the file after reloading or closing this tab.";

function FileStatus({
  state,
  reminder,
}: {
  state: ReturnType<typeof useFileState>;
  reminder: boolean;
}) {
  const synced = state === "synced";
  const failed = state === "paused" || state === "changed";
  const supported = canSyncFile();
  return (
    <>
      {supported && !rememberFile() && <p>{sessionNotice}</p>}
      {failed && (
        <p>
          {state === "changed"
            ? "The file changed outside this app. Choose a new file to keep both copies."
            : "Unable to sync. Check file access and choose a file again."}
        </p>
      )}
      {!synced && !failed && reminder && (
        <p>Clearing browser data can erase this vault.</p>
      )}
      {supported && !reminder && (
        <p>
          {synced
            ? "Changes update the encrypted file. Stopping sync leaves the file on your device."
            : "Choose a file to keep an encrypted copy up to date after each change."}
        </p>
      )}
    </>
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
  const failed = state === "paused" || state === "changed";
  const supported = canSyncFile();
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
      <FileStatus state={state} reminder={!!dismiss} />
      {!dismiss && <p>Download a one-time encrypted copy to import later.</p>}
      {error && <p>Download failed. Try exporting from the vault.</p>}
      {supported && !synced && (
        <FormCommit
          buttonRef={syncButton}
          label={failed ? "Choose file again" : "Sync to file"}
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
        // The queued refresh may still discover a disconnect from another tab.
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
  const failed = state === "paused" || state === "changed";
  const before = useRef<Element | null>(null);
  const closed =
    inEditor ||
    location.pathname === "/settings/integrations" ||
    hidden ||
    (!failed && (!saved || state !== "off"));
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
  const dismiss = () => setHidden(true);
  const choices = <Options scope={scope} dismiss={dismiss} />;
  if (narrow)
    return (
      <details
        className="backup-reminder"
        aria-label="Vault backup"
        onFocusCapture={remember}
      >
        <summary>{failed ? "File sync paused" : "Back up your vault"}</summary>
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
  const supported = canSyncFile();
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
      outcome === "cancelled"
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
              Clearing browser data can erase your vault. An encrypted file
              stays on your device and can be imported later.
            </p>
          </header>
          <output>
            {busy
              ? "Waiting for file access and the first backup…"
              : message ||
                (!scope
                  ? "This vault can’t be exported yet."
                  : !supported
                    ? "This browser doesn’t support automatic file updates."
                    : "Choose a dedicated file and allow OpenSesame to update it after each change.")}
          </output>
          {supported && !rememberFile() && <p>{sessionNotice}</p>}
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
                description="Keep one encrypted copy up to date"
                onClick={choose}
                icon={<IconRefresh size={20} />}
              />
            )}
            {scope && (
              <RoadButton
                className="road"
                name="Download encrypted copy"
                descriptionId="once-file"
                description="One snapshot of the vault as it is now"
                onClick={download}
                icon={<IconDownload size={20} />}
              />
            )}
            <RoadButton
              className="road"
              name="Other backup options"
              descriptionId="other-file"
              description="Connect a provider in Settings"
              onClick={() => {
                navigate("/settings/integrations#integration-backups");
                done();
              }}
              icon={<IconSettings size={20} />}
            />
          </fieldset>
          <button
            type="button"
            className="unlock__switch"
            disabled={busy}
            onClick={done}
          >
            Continue without a backup
          </button>
        </div>
      </div>
    </div>
  );
}
