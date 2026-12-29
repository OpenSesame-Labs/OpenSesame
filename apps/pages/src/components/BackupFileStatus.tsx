import { useSyncExternalStore } from "react";
import { canSyncFile } from "../lib/backup-access.js";
import {
  backupFile,
  rememberFile,
  syncPaused,
} from "../lib/backup-file-sync.js";
import { installPersisted, subscribeInstall } from "../lib/install.js";
export const accessNotice = () =>
  rememberFile()
    ? "Sync resumes on unlock if your browser remembers file access."
    : "Reconnect the file after reloading or closing this tab.";

function pauseReason(state: ReturnType<typeof backupFile.state>) {
  if (state === "permission")
    return "Allow file access to resume updates to your saved backup.";
  if (state === "changed")
    return "The file changed outside this app. Choose a new file to keep both copies.";
  return "Unable to sync. Check file access and choose a file again.";
}

export function FileStatus({
  state,
  reminder,
}: {
  state: ReturnType<typeof backupFile.state>;
  reminder: boolean;
}) {
  const synced = state === "synced";
  const failed = syncPaused(state);
  const supported = canSyncFile();
  return (
    <>
      {supported && <p>{accessNotice()}</p>}
      {failed && (
        <p>
          {supported
            ? pauseReason(state)
            : "File access is unavailable. Download a copy or restore file access in your browser."}
        </p>
      )}
      {!synced && !failed && reminder && (
        <p>Clearing browser data can erase this vault.</p>
      )}
      {supported && !reminder && (
        <p>
          {synced
            ? "Stopping sync leaves the encrypted file on your device."
            : "Choose a file for automatic encrypted backups."}
        </p>
      )}
    </>
  );
}

export function LocalStatus({ scope }: { scope: string }) {
  const status = useSyncExternalStore(backupFile.subscribe, () =>
    backupFile.local(scope),
  );
  const protectedFiles = useSyncExternalStore(
    subscribeInstall,
    installPersisted,
  );
  if (status === "session")
    return (
      <p>
        This vault may only last until you close this tab. Download a copy now.
      </p>
    );
  if (status === "unavailable")
    return (
      <p>Couldn’t sync a local copy. Download a copy to keep your changes.</p>
    );
  if (status === "saving")
    return <p>Saving an encrypted copy in this browser…</p>;
  return (
    <p aria-live="polite">
      Encrypted copy saved in this browser. Edits sync automatically.{" "}
      {!protectedFiles && "Low storage may erase it."}
    </p>
  );
}
