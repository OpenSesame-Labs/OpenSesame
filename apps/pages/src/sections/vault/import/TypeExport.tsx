/**
 * One type's Export (`vault.interop-formats`): the items of the type a list
 * shows, written as a FIDO Credential Exchange Format document another
 * manager reads (ADR 0052, decision 1).
 *
 * A CXF document is plain text: every secret of that type is readable in the
 * file. So the sheet says so before anything is written, the save key stays
 * shut until the person ticks that they understand, and only that tick is the
 * `humanConfirmed` the writer demands. The whole vault's export, beside its
 * name in the header, is the encrypted backup and never this.
 */

import type { VaultTypeScope } from "@opensesame/app-core/lib/capabilities/runtime-contract.js";
import {
  dismissNotice,
  setStatusNotice,
} from "@opensesame/app-core/lib/notices.js";
import {
  buildCxfExport,
  serializeCxfExport,
} from "@opensesame/app-core/lib/vault/export/cxf.js";
import { openVaultLabel } from "@opensesame/app-core/lib/vaults.js";
import { typeProse } from "@opensesame/app-core/sections/vault/import/preview.js";
import {
  type VaultItem,
  itemTypeId,
  listedItems,
} from "@opensesame/vault-core";
import { useCallback, useRef, useState } from "react";
import {
  type CeremonyFact,
  CeremonyShell,
} from "../../../components/CeremonyShell.js";
import { IconUpload, IconX } from "../../../components/Icons.js";
import { StatusMark } from "../../../components/StatusMark.js";
import { useModalFocus } from "../../../lib/modal-focus.js";
import { useVault } from "../../../lib/vault/hooks.js";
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

function useTypeExport(scope: VaultTypeScope) {
  const vault = useVault();
  const [saved, setSaved] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const items = itemsOfType(vault.items, scope.typeId);
  // What the writer would carry, before anything is written: a type CXF
  // cannot hold, or passwords it withholds, are said, never silently dropped.
  const preview = buildCxfExport(
    { v: 1, items, folders: vault.folders },
    { humanConfirmed: true },
  );
  const carried = preview.document.accounts[0]?.items.length ?? 0;
  const left = preview.skipped.length;
  const withheld = preview.withheld;
  const save = useCallback(async () => {
    try {
      const chosen = itemsOfType(vault.items, scope.typeId);
      const { document } = buildCxfExport(
        { v: 1, items: chosen, folders: vault.folders },
        { humanConfirmed: true },
      );
      if ((document.accounts[0]?.items.length ?? 0) === 0) {
        throw new Error("CXF cannot carry any of these items.");
      }
      const fileName = typeExportFileName(scope.typeId);
      const outcome = await withWakeLock(() =>
        Promise.resolve(
          downloadSeams.save(
            fileName,
            serializeCxfExport(document),
            "application/json",
          ),
        ),
      );
      if (outcome === "cancelled") return;
      setSaved(fileName);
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
  }, [vault.items, vault.folders, scope.typeId]);
  return { count: items.length, carried, left, withheld, saved, error, save };
}

type TypeExportState = {
  count: number;
  carried: number;
  left: number;
  withheld: number;
  saved: string | null;
  error: string | null;
};

function typeExportSummary(scope: VaultTypeScope, state: TypeExportState) {
  const { count, carried, left, withheld, saved, error } = state;
  const words = typeProse(scope.label);
  const facts: CeremonyFact[] = [
    { key: "Vault", value: openVaultLabel() },
    { key: "Type", value: scope.label },
    { key: "Items", value: String(carried) },
    { key: "Format", value: "CXF, not encrypted" },
  ];
  if (left > 0) facts.push({ key: "Left out", value: String(left) });
  if (withheld > 0)
    facts.push({ key: "Passwords held back", value: String(withheld) });
  if (saved) facts.push({ key: "File", value: saved });
  const problem =
    error ??
    (count === 0
      ? `There are no ${words} to export.`
      : carried === 0
        ? `CXF cannot carry ${words}.`
        : null);
  return { facts, problem };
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
  const [understood, setUnderstood] = useState(false);
  const { count, carried, left, withheld, saved, error, save } =
    useTypeExport(scope);
  const words = typeProse(scope.label);
  const title = `Export ${words}`;
  const { facts, problem } = typeExportSummary(scope, {
    count,
    carried,
    left,
    withheld,
    saved,
    error,
  });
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
        // biome-ignore lint/a11y/useSemanticElements: native <dialog open> inerts the page and paints a blank top-layer surface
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
          <CeremonyShell
            ok={problem === null}
            top={saved && problem === null ? "Saved" : undefined}
            name="Plain CXF file"
            facts={facts}
            primary={
              carried > 0
                ? {
                    label: saved ? "Save again" : "Save plain file",
                    disabled: !understood,
                    onClick: () => void save(),
                  }
                : undefined
            }
          >
            <p>
              Other password managers import this file. Anyone who opens it can
              read every one of these {words}. Delete it once it is imported.
            </p>
            <label className="check">
              <input
                type="checkbox"
                checked={understood}
                onChange={(event) => setUnderstood(event.target.checked)}
              />
              <span>I understand this file is not encrypted</span>
            </label>
            {problem ? (
              <p className="vexport__marks">
                <StatusMark tone="err" label={problem} />
              </p>
            ) : null}
          </CeremonyShell>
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

/** Export in one type's list: that type's items as a plain CXF file. */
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
