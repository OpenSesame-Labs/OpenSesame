import { useSyncExternalStore } from "react";
import { canSyncFile, rememberFile } from "../lib/backup-access.js";
import { backupFile, syncPaused } from "../lib/backup-file-sync.js";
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

const KEPT = "Encrypted copy saved in this browser. Edits sync automatically.";
const LOW_STORAGE = "Low storage may erase it.";

/**
 * The words change by themselves a moment after they are drawn. The room for
 * the longest of them is kept from the start, so no key below moves while
 * someone is pressing it.
 */
export function LocalStatus({ scope }: { scope: string }) {
  const status = useSyncExternalStore(backupFile.subscribe, () =>
    backupFile.local(scope),
  );
  const protectedFiles = useSyncExternalStore(
    subscribeInstall,
    installPersisted,
  );
  return (
    <p
      className="backup-local"
      data-longest={`${KEPT} ${LOW_STORAGE}`}
      aria-live="polite"
    >
      <span>{localWords(status, protectedFiles)}</span>
    </p>
  );
}

function localWords(
  status: ReturnType<typeof backupFile.local>,
  protectedFiles: boolean,
): string {
  if (status === "session")
    return "This vault may only last until you close this tab. Download a copy now.";
  if (status === "unavailable")
    return "Couldn’t sync a local copy. Download a copy to keep your changes.";
  if (status === "saving") return "Saving an encrypted copy in this browser…";
  return protectedFiles ? KEPT : `${KEPT} ${LOW_STORAGE}`;
}
