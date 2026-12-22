/**
 * One type's Export (`vault.interop-formats`): the items of the type a list
 * shows. By default, an encrypted file: those items sealed under the vault's own key
 * (`VaultStore.exportSealedItems`), in the vault backup's format, so the
 * vault's own unlock opens it and Import into vault merges it back.
 *
 * Or a FIDO Credential Exchange Format document another manager reads (ADR
 * 0052, decision 1). That one is plain text: every secret of the type is
 * readable in the file. So the sheet says so first, the save key stays shut
 * until the person ticks that they understand, and only that tick is the
 * `humanConfirmed` the writer demands.
 */

import type { VaultTypeScope } from "@opensesame/app-core/lib/capabilities/runtime-contract.js";
import {
  dismissNotice,
  setStatusNotice,
} from "@opensesame/app-core/lib/notices.js";
import {
  buildCxfExport,
  countCxfExport,
  serializeCxfExport,
} from "@opensesame/app-core/lib/vault/export/cxf.js";
import {
  exportOpener,
  exportRefusal,
} from "@opensesame/app-core/lib/vault/offline-backup-file.js";
import { openVaultLabel } from "@opensesame/app-core/lib/vaults.js";
import { typeProse } from "@opensesame/app-core/sections/vault/import/preview.js";
import {
  type VaultItem,
  itemTypeId,
  listedItems,
} from "@opensesame/vault-core";
import { useCallback, useId, useRef, useState } from "react";
import {
  type CeremonyFact,
  CeremonyShell,
} from "../../../components/CeremonyShell.js";
import { IconUpload, IconX } from "../../../components/Icons.js";
import { StatusMark } from "../../../components/StatusMark.js";
import { useModalFocus } from "../../../lib/modal-focus.js";
import { useVault, useVaultStore } from "../../../lib/vault/hooks.js";
import { withWakeLock } from "../../../lib/wake-lock.js";
import { downloadSeams } from "../../../screens/capabilities/download.js";
import { useAddEntry } from "../add-menu.js";

const NOTICE = "vault-type-export";

/** The live items of one type, as its list shows them. */
export function itemsOfType(
  items: readonly VaultItem[],
  typeId: string,
): VaultItem[] {
  return listedItems(items).filter(
    (item) => item.deletedAt === null && itemTypeId(item) === typeId,
  );
}

/** `opensesame-cards-2026-12-19.cxf.json`: the type and the day, dated. */
export function typeExportFileName(typeId: string, now = new Date()): string {
  return `opensesame-${typeId}-${now.toISOString().slice(0, 10)}.cxf.json`;
}

function messageOf<Thrown>(caught: Thrown): string {
  return caught instanceof Error ? caught.message : "Export failed.";
}

type ExportFormat = "sealed" | "plain";
type SavedFile = Readonly<{ fileName: string; text: string }>;

/** `opensesame-cards-encrypted-2026-12-22.json`: sealed under the vault's key. */
export function sealedTypeFileName(typeId: string, now = new Date()): string {
  return `opensesame-${typeId}-encrypted-${now.toISOString().slice(0, 10)}.json`;
}

/** Save what `make` writes; say what failed in the sheet and as a notice. */
function useFileSave() {
  const [saved, setSaved] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const save = useCallback(async (make: () => Promise<SavedFile>) => {
    try {
      const file = await make();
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
  }, []);
  const reset = useCallback(() => {
    setSaved(null);
    setError(null);
  }, []);
  return { saved, error, save, reset };
}

function useTypeExport(
  scope: VaultTypeScope,
  format: ExportFormat,
  understood: boolean,
) {
  const vault = useVault();
  const store = useVaultStore();
  const file = useFileSave();
  const items = itemsOfType(vault.items, scope.typeId);
  // What the writer would carry, before anything is written: a type CXF
  // cannot hold, or passwords it withholds, are said, never silently dropped.
  // Counting makes no document: the plain text exists only once confirmed.
  const { carried, skipped: left, withheld } = countCxfExport(items);
  const refusal = exportRefusal(vault);
  const sealed = useCallback(async (): Promise<SavedFile> => {
    const chosen = itemsOfType(vault.items, scope.typeId);
    const text = await store.exportSealedItems(
      new Set(chosen.map((item) => item.id)),
    );
    return { fileName: sealedTypeFileName(scope.typeId), text };
  }, [store, vault.items, scope.typeId]);
  const plain = useCallback(async (): Promise<SavedFile> => {
    // The narrowed tick is the `true` the writer's type demands.
    if (!understood) throw new Error("Tick that you understand first.");
    const chosen = itemsOfType(vault.items, scope.typeId);
    const { document } = buildCxfExport(
      { v: 1, items: chosen, folders: vault.folders },
      { humanConfirmed: understood },
    );
    if ((document.accounts[0]?.items.length ?? 0) === 0) {
      throw new Error("CXF cannot carry any of these items.");
    }
    return {
      fileName: typeExportFileName(scope.typeId),
      text: serializeCxfExport(document),
    };
  }, [vault.items, vault.folders, scope.typeId, understood]);
  const save = () => void file.save(format === "sealed" ? sealed : plain);
  const opener = exportOpener(vault.header) ?? "this vault's unlock";
  return {
    count: items.length,
    carried,
    left,
    withheld,
    refusal,
    opener,
    ...file,
    save,
  };
}

function typeExportSummary(
  scope: VaultTypeScope,
  format: ExportFormat,
  state: ReturnType<typeof useTypeExport>,
) {
  const { count, carried, left, withheld, saved, error, refusal } = state;
  const words = typeProse(scope.label);
  const sealed = format === "sealed";
  const facts: CeremonyFact[] = [
    { key: "Vault", value: openVaultLabel() },
    { key: "Type", value: scope.label },
    { key: "Items", value: String(sealed ? count : carried) },
    sealed
      ? { key: "Opens with", value: state.opener }
      : { key: "Format", value: "CXF, not encrypted" },
  ];
  if (!sealed && left > 0) facts.push({ key: "Left out", value: String(left) });
  if (!sealed && withheld > 0)
    facts.push({ key: "Passwords held back", value: String(withheld) });
  if (saved) facts.push({ key: "File", value: saved });
  const empty = count === 0 ? `There are no ${words} to export.` : null;
  const problem = sealed
    ? (error ?? empty ?? refusal)
    : (error ?? empty ?? (carried === 0 ? `CXF cannot carry ${words}.` : null));
  return { facts, problem };
}

function FormatChoice({
  format,
  choose,
}: {
  format: ExportFormat;
  choose: (next: ExportFormat) => void;
}) {
  const name = useId();
  const radio = (value: ExportFormat, label: string) => (
    <label className="check">
      <input
        type="radio"
        name={name}
        checked={format === value}
        onChange={() => choose(value)}
      />
      <span>{label}</span>
    </label>
  );
  return (
    <fieldset className="imp__options">
      <legend>Save as</legend>
      {radio("sealed", "Encrypted, for this vault's Import")}
      {radio("plain", "Plain CXF, for another password manager")}
    </fieldset>
  );
}

function PlainWarning({
  words,
  understood,
  setUnderstood,
}: {
  words: string;
  understood: boolean;
  setUnderstood: (next: boolean) => void;
}) {
  return (
    <>
      <p>
        Other password managers import this file. Anyone who opens it can read
        every one of these {words}. Delete it once it is imported.
      </p>
      <label className="check">
        <input
          type="checkbox"
          checked={understood}
          onChange={(event) => setUnderstood(event.target.checked)}
        />
        <span>I understand this file is not encrypted</span>
      </label>
    </>
  );
}

function TypeExportBody({ scope }: { scope: VaultTypeScope }) {
  const [format, setFormat] = useState<ExportFormat>("sealed");
  const [understood, setUnderstood] = useState(false);
  const state = useTypeExport(scope, format, understood);
  const words = typeProse(scope.label);
  const { facts, problem } = typeExportSummary(scope, format, state);
  const sealed = format === "sealed";
  const able = sealed
    ? state.count > 0 && state.refusal === null
    : state.carried > 0;
  const choose = (next: ExportFormat) => {
    setFormat(next);
    state.reset();
  };
  return (
    <CeremonyShell
      ok={problem === null}
      top={state.saved && problem === null ? "Saved" : undefined}
      name={sealed ? "Encrypted file" : "Plain CXF file"}
      facts={facts}
      primary={
        able
          ? {
              label: state.saved
                ? "Save again"
                : sealed
                  ? "Save encrypted file"
                  : "Save plain file",
              disabled: !sealed && !understood,
              onClick: state.save,
            }
          : undefined
      }
    >
      <FormatChoice format={format} choose={choose} />
      {sealed ? (
        <p>
          Sealed like the vault's backup: only {state.opener} opens it, and
          Import into vault, beside the vault's name, brings these {words} back.
        </p>
      ) : (
        <PlainWarning
          words={words}
          understood={understood}
          setUnderstood={setUnderstood}
        />
      )}
      {problem ? (
        <p className="vexport__marks">
          <StatusMark tone="err" label={problem} />
        </p>
      ) : null}
    </CeremonyShell>
  );
}

function TypeExportSheet({
  scope,
  onClose,
}: {
  scope: VaultTypeScope;
  onClose: () => void;
}) {
  const sheetRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  useModalFocus(true, sheetRef, closeRef, onClose);
  const title = `Export ${typeProse(scope.label)}`;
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
        aria-label={title}
        aria-modal="true"
      >
        <div className="sheet__head">
          <span className="sheet__mark" aria-hidden="true">
            <IconUpload size={20} />
          </span>
          <div className="sheet__grow">
            <h2>{title}</h2>
          </div>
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
          <TypeExportBody scope={scope} />
        </div>
      </div>
    </div>
  );
}

function useTypeExportFlow(scope: VaultTypeScope) {
  const [open, setOpen] = useState(false);
  const show = useCallback(() => setOpen(true), []);
  const close = useCallback(() => setOpen(false), []);
  return {
    open,
    show,
    element: open ? <TypeExportSheet scope={scope} onClose={close} /> : null,
  };
}

/** Export in one type's list: that type's items, encrypted or as plain CXF. */
export function TypeExportKey(scope: VaultTypeScope) {
  const flow = useTypeExportFlow(scope);
  const name = `Export ${typeProse(scope.label)}`;
  return (
    <>
      <button
        type="button"
        className="icon-btn icon-btn--sm"
        aria-label={name}
        title={name}
        aria-haspopup="dialog"
        aria-expanded={flow.open}
        onClick={flow.show}
      >
        <IconUpload size={15} />
      </button>
      {flow.element}
    </>
  );
}

/** The same export on a phone: held on the Add button and slid down. */
export function TypeExportEntry(scope: VaultTypeScope) {
  const flow = useTypeExportFlow(scope);
  useAddEntry({
    id: "export",
    label: `Export ${typeProse(scope.label)}`,
    order: 20,
    slide: "down",
    run: flow.show,
  });
  return flow.element;
}
