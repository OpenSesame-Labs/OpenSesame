import {
  dismissNotice,
  setStatusNotice,
} from "@opensesame/app-core/lib/notices.js";
import {
  exportOpener,
  exportRefusal,
  offlineBackupFile,
} from "@opensesame/app-core/lib/vault/offline-backup-file.js";
import { openVaultLabel } from "@opensesame/app-core/lib/vaults.js";
import { listedItems } from "@opensesame/vault-core";
import { useCallback, useRef, useState } from "react";
import {
  type CeremonyFact,
  CeremonyShell,
} from "../../components/CeremonyShell.js";
import { openContextMenu } from "../../components/context-menu/menu-model.js";
import { IconKey } from "../../components/IconKey.js";
import {
  IconDots,
  IconDownload,
  IconUpload,
  IconX,
} from "../../components/Icons.js";
import { SetupTip } from "../../components/SetupTip.js";
import { StatusMark } from "../../components/StatusMark.js";
import {
  directoryPickerAvailable,
  downloadBlob,
  pickDirectory,
  saveTextToDirectory,
} from "../../lib/file-system.js";
import { useModalFocus } from "../../lib/modal-focus.js";
import { useVault } from "../../lib/vault/hooks.js";
import { withWakeLock } from "../../lib/wake-lock.js";
import { downloadSeams } from "../../screens/capabilities/download.js";
import { useGuideTarget } from "../../tutorial/registry/react.jsx";

const NOTICE = "vault-export";

function messageOf<Thrown>(caught: Thrown): string {
  return caught instanceof Error ? caught.message : "Export failed.";
}

function exportFacts(vault: ReturnType<typeof useVault>): CeremonyFact[] {
  const live = listedItems(vault.items).filter(
    (item) => item.deletedAt === null,
  ).length;
  return [
    { key: "Vault", value: openVaultLabel() },
    { key: "Items", value: String(live) },
    {
      key: "Opens with",
      value: exportOpener(vault.header) ?? "the master password",
    },
    { key: "Holds", value: "ciphertext only" },
  ];
}

function useExportActions(vault: ReturnType<typeof useVault>) {
  const [saved, setSaved] = useState<string | null>(null);
  const [folderSaved, setFolderSaved] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const save = useCallback(async () => {
    try {
      const file = offlineBackupFile(vault);
      const outcome = await withWakeLock(() =>
        Promise.resolve(
          downloadSeams.save(file.fileName, file.text, "application/json"),
        ),
      );
      if (outcome === "cancelled") return;
      setSaved(file.fileName);
      setError(null);
      dismissNotice(NOTICE);
    } catch (caught) {
      const message = messageOf(caught);
      setError(message);
      setStatusNotice({
        id: NOTICE,
        tone: "err",
        title: "Export",
        body: message,
      });
    }
  }, [vault]);

  const download = useCallback(() => {
    try {
      const file = offlineBackupFile(vault);
      downloadBlob(
        new Blob([file.text], { type: "application/json" }),
        file.fileName,
      );
      setSaved(file.fileName);
      setError(null);
      dismissNotice(NOTICE);
    } catch (caught) {
      const message = messageOf(caught);
      setError(message);
      setStatusNotice({
        id: NOTICE,
        tone: "err",
        title: "Export",
        body: message,
      });
    }
  }, [vault]);

  const saveToFolder = useCallback(async () => {
    try {
      const directory = await pickDirectory();
      if (directory === null) return;
      const file = offlineBackupFile(vault);
      await withWakeLock(() =>
        saveTextToDirectory(
          directory,
          file.fileName,
          file.text,
          "application/json",
        ),
      );
      setFolderSaved(directory.name);
      setError(null);
    } catch (caught) {
      setError(messageOf(caught));
    }
  }, [vault]);

  return { saved, folderSaved, error, save, saveToFolder, download };
}

/** Explicit browser delivery is distinct from the primary native save picker. */
function ExportBackupMenu({
  disabled,
  onDownload,
}: {
  disabled: boolean;
  onDownload: () => void;
}) {
  return (
    <IconKey
      small
      label="Backup actions"
      disabled={disabled}
      aria-haspopup="menu"
      onClick={(event) => {
        const anchor = event.currentTarget;
        const rect = anchor.getBoundingClientRect();
        openContextMenu(
          {
            clientX: rect.right,
            clientY: rect.bottom,
            preventDefault: () => event.preventDefault(),
          },
          anchor,
          "Backup actions",
          [
            [
              {
                id: "download-encrypted-backup",
                label: "Download backup",
                icon: <IconDownload size={16} />,
                run: onDownload,
              },
            ],
          ],
        );
      }}
    >
      <IconDots size={16} />
    </IconKey>
  );
}

/**
 * The encrypted backup (`backup.local-encrypted`): the vault's sealed body
 * and wrapping header in one file, the master password still its key.
 * Never a plaintext dump — nothing here decrypts an item — and a vault with
 * no enrolled unlock is refused rather than written into a file nobody can read.
 */
function ExportSheet({ onClose }: { onClose: () => void }) {
  const sheetRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  useModalFocus(true, sheetRef, closeRef, onClose);
  const vault = useVault();
  const refusal = exportRefusal(vault);
  const canSaveFolder = directoryPickerAvailable();
  const { saved, folderSaved, error, save, saveToFolder, download } =
    useExportActions(vault);
  const problem = error ?? refusal;

  const facts = exportFacts(vault);
  if (saved) facts.push({ key: "File", value: saved });
  if (folderSaved) facts.push({ key: "Folder", value: folderSaved });

  return (
    <div className="sheet-layer">
      <button
        type="button"
        className="scrim"
        aria-label="Close"
        onClick={onClose}
      />
      <div
        ref={sheetRef}
        className="sheet"
        role="dialog"
        aria-label="Export encrypted vault"
        aria-modal="true"
      >
        <div className="sheet__head">
          <span className="sheet__mark" aria-hidden="true">
            <IconUpload size={20} />
          </span>
          <div className="sheet__grow">
            <h2>Export</h2>
          </div>
          <ExportBackupMenu disabled={refusal !== null} onDownload={download} />
          <button
            ref={closeRef}
            type="button"
            className="icon-btn"
            aria-label="Close"
            title="Close"
            onClick={onClose}
          >
            <IconX size={18} />
          </button>
        </div>
        <div className="sheet__body">
          <CeremonyShell
            ok={problem === null}
            top={saved && problem === null ? "Saved" : undefined}
            name="Encrypted backup"
            facts={facts}
            primary={
              refusal === null
                ? { label: saved ? "Save again" : "Save backup", onClick: save }
                : undefined
            }
            secondary={
              refusal === null && canSaveFolder
                ? { label: "Save to folder", onClick: saveToFolder }
                : undefined
            }
          >
            {problem ? (
              <p className="vexport__marks">
                <StatusMark tone="err" label={problem} />
              </p>
            ) : null}
          </CeremonyShell>
          {problem === null && (saved || folderSaved) ? (
            <SetupTip topic="backup" onOpen={onClose} />
          ) : null}
        </div>
      </div>
    </div>
  );
}

/** The export flow: the encrypted-backup sheet, opened and closed. */
export function useExportFlow() {
  const [open, setOpen] = useState(false);
  const show = useCallback(() => setOpen(true), []);
  const close = useCallback(() => setOpen(false), []);
  return {
    open,
    show,
    close,
    element: open ? <ExportSheet onClose={close} /> : null,
  };
}

/**
 * The vault's Export key, beside its name and lock in the header: opens the
 * whole vault's encrypted-backup sheet.
 */
export function ExportKey() {
  const guideRef = useGuideTarget<HTMLButtonElement>("vault.export");
  const flow = useExportFlow();
  return (
    <>
      <button
        ref={guideRef}
        type="button"
        className="icon-btn"
        data-vault-transfer=""
        aria-label="Export vault"
        title="Export an encrypted backup of this vault"
        aria-haspopup="dialog"
        aria-expanded={flow.open}
        onClick={flow.show}
      >
        <IconUpload size={18} />
      </button>
      {flow.element}
    </>
  );
}

import { useStorageRiskNotice } from "../../lib/storage-risk-notice.js";
export function UnlockedStorage({
  tomb,
  items,
}: {
  tomb: string;
  items: Parameters<typeof useStorageRiskNotice>[2];
}) {
  const flow = useExportFlow();
  useStorageRiskNotice("unlocked", tomb, items, false, flow.show);
  return flow.element;
}
