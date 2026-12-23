import type { VaultTypeScope } from "@opensesame/app-core/lib/capabilities/runtime-contract.js";
import {
  recoveryQuestionOpen,
  subscribePendingImport,
  subscribeRecoveryOffer,
  takePendingImport,
} from "@opensesame/app-core/lib/vault/pending-import.js";
import {
  IMPORT_ACCEPT,
  type ImportScope,
  importScopeFor,
  scopedAccept,
  typeProse,
} from "@opensesame/app-core/sections/vault/import/preview.js";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { IconDownload } from "../../../components/Icons.js";
import { useGuideTarget } from "../../../tutorial/registry/react.jsx";
import { useAddEntry } from "../add-menu.js";
import { ImportSheet } from "./ImportSheet.js";

/**
 * The import flow: the OS file picker, and the sheet the chosen file opens
 * beside the list, where it is previewed and merged under a second, explicit
 * action (ADR 0052 §6). Nothing is read until a file is picked, and nothing is
 * written until the sheet commits. Without a scope it is the whole vault's,
 * and it takes a file chosen at the door; with one, it is one type's own.
 */
function useImportFlow(scope: ImportScope | null = null) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const fileNow = useRef<File | null>(file);
  fileNow.current = file;
  const queued = useRef(false);
  // A file chosen at the door waited for this vault (ADR 0188): whichever Import
  // key mounts first takes it, so its sheet is open as soon as the vault is.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a key's scope is fixed for its life
  useEffect(() => {
    if (scope !== null) return;
    const take = () => {
      if (fileNow.current !== null) {
        queued.current = true;
        return;
      }
      const waiting = takePendingImport();
      if (waiting) setFile(waiting);
    };
    take();
    return subscribePendingImport(take);
  }, []);
  // One question at a time: a new vault asks about its recovery key first.
  const offered = useSyncExternalStore(
    subscribeRecoveryOffer,
    recoveryQuestionOpen,
    () => false,
  );
  const pick = useCallback(() => fileRef.current?.click(), []);
  const close = useCallback(() => {
    setFile(null);
    if (!queued.current) return;
    queued.current = false;
    const waiting = takePendingImport();
    if (waiting) setFile(waiting);
  }, []);
  const element = (
    <>
      <input
        ref={fileRef}
        type="file"
        accept={scope ? scopedAccept(scope) : IMPORT_ACCEPT}
        className="visually-hidden"
        tabIndex={-1}
        aria-label="Choose a file to import"
        onChange={(event) => {
          const picked = event.target.files?.[0];
          // Cleared so the same file can be picked again after a cancel.
          event.target.value = "";
          if (picked) setFile(picked);
        }}
      />
      {file && !offered ? (
        <ImportSheet
          file={file}
          scope={scope}
          onRepick={pick}
          onClose={close}
        />
      ) : null}
    </>
  );
  return { pick, close, open: file !== null, element };
}

/**
 * The vault's Import key (`vault.interop-formats`), beside its name and lock
 * in the header: it brings files into the whole vault. It opens the OS file
 * picker directly — the one click before the dialog.
 */
export function ImportKey() {
  const guideRef = useGuideTarget<HTMLButtonElement>("vault.import");
  const flow = useImportFlow();
  return (
    <>
      <button
        ref={guideRef}
        type="button"
        className="icon-btn"
        data-vault-transfer=""
        aria-label="Import into vault"
        title="Import into this vault"
        aria-haspopup="dialog"
        aria-expanded={flow.open}
        onClick={flow.pick}
      >
        <IconDownload size={18} />
      </button>
      {flow.element}
    </>
  );
}

type TypeScope = VaultTypeScope;

/**
 * Import in one type's list (`vault.interop-formats`): the picker offers only
 * the files that carry that type, and only that type lands. Absent for a type
 * no import can bring in.
 */
export function TypeImportKey({ typeId, label }: TypeScope) {
  const scope = importScopeFor(typeId, label);
  return scope ? <ScopedImportKey scope={scope} /> : null;
}

function ScopedImportKey({ scope }: { scope: ImportScope }) {
  const flow = useImportFlow(scope);
  const name = `Import ${typeProse(scope.label)}`;
  return (
    <>
      <button
        type="button"
        className="icon-btn icon-btn--sm"
        aria-label={name}
        title={name}
        aria-haspopup="dialog"
        aria-expanded={flow.open}
        onClick={flow.pick}
      >
        <IconDownload size={15} />
      </button>
      {flow.element}
    </>
  );
}

/**
 * The same import as one of the Add button's other ways on a phone: held and
 * slid up, in the list of the type it brings in.
 */
export function TypeImportEntry({ typeId, label }: TypeScope) {
  const scope = importScopeFor(typeId, label);
  return scope ? <ScopedImportEntry scope={scope} /> : null;
}

function ScopedImportEntry({ scope }: { scope: ImportScope }) {
  const flow = useImportFlow(scope);
  useAddEntry({
    id: "import",
    label: `Import ${typeProse(scope.label)}`,
    order: 10,
    slide: "up",
    run: flow.pick,
  });
  return flow.element;
}
