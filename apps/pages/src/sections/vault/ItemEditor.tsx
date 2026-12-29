import { registerDraftSaver } from "@opensesame/app-core/lib/dirty-edit.js";
import { defaultCreatableKind } from "@opensesame/app-core/lib/item-kinds.js";
import {
  acceptsDraftUsername,
  nameForPickedFile,
} from "@opensesame/app-core/lib/vault/new-draft.js";
import { reportGuideActivation } from "@opensesame/app-core/tutorial/registry/targets.js";
import { overlapCast } from "@opensesame/os-domain";
import {
  type AccountItem,
  type Folder,
  type VaultItem,
  definitionFor,
  itemTypeId,
  itemTypeRegistry,
} from "@opensesame/vault-core";
import type { FieldValue } from "@opensesame/vault-item-types";
import {
  type FormEvent,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import { Link, useLocation, useParams, useSearchParams } from "react-router";
import { usePackSnapshot } from "../../bindings/type-packs.js";
import { useWebMcpLoginDraft } from "../../bindings/webmcp-login-draft.js";
import { EmptyTip } from "../../components/EmptyTip.js";
import { FailureNotice } from "../../components/FailureNotice.js";
import { IconChevronLeft } from "../../components/Icons.js";
import { useVault, useVaultStore } from "../../lib/vault/hooks.js";
import { useOpenedFromList } from "../../lib/vault-list-path.js";
import { AccountFields } from "./AccountFields.js";
import { CredentialFields } from "./CredentialFields.js";
import {
  BatchAddNote,
  EditorActions,
  NoBackupNote,
  readBatchRun,
  takeSaveThen,
  useBatchAdd,
} from "./EditorActions.js";
import { EditorExtras } from "./EditorExtras.js";
import { EditorTitle } from "./EditorTitle.js";
import { UnknownItemType } from "./EditorType.js";
import { useEditorContributions } from "./item-contributions.js";
import {
  type EditorPersistResult,
  editorDraftError,
  editorSaveVerb,
  persistEditorDraft,
} from "./item-editor-persist.js";
import { namePlaceholder } from "./item-name.js";
import { NativeItemFields } from "./NativeItemFields.js";
import { SecretValueField } from "./SecretInput.js";
import {
  blankDraft,
  freshAccount,
  named,
  readKeptDraftId,
  useKeptDraft,
  useSeededDraft,
} from "./seed-draft.js";
import { TypedFieldInputs } from "./TypedFields.js";
import { useEditorPath } from "./useEditorPath.js";

export function ItemEditor({ mode }: { mode: "new" | "edit" }) {
  const { kind, itemId } = useParams();
  usePackSnapshot();
  // Each "Save and add another", and each kept draft, is a whole fresh form.
  const batch = readBatchRun(useLocation().state)?.round ?? 0;
  const round = readKeptDraftId(useSearchParams()[0]) ?? batch;
  const [sealed, renew] = useReducer((count: number) => count + 1, 0);
  // A link that names no type opens the default one, which can be late too.
  const type = kind ?? defaultCreatableKind();
  if (mode === "new" && !itemTypeRegistry().has(type)) {
    return <UnknownItemType kind={type} named={kind !== undefined} />;
  }
  return (
    <EditorForm
      key={`${mode}:${kind ?? ""}:${itemId ?? ""}:${round}:${sealed}`}
      mode={mode}
      renew={renew}
    />
  );
}

/** The latest value, including renders that returned before a saver ran. */
function useLatest<T>(value: T): { readonly current: T } {
  const ref = useRef(value);
  ref.current = value;
  return ref;
}

type EditorFormProps = { mode: "new" | "edit"; renew: () => void };

function EditorForm({ mode, renew }: EditorFormProps) {
  const { kind: kindParam, itemId } = useParams();
  const [search] = useSearchParams();
  const { fromList, listPath } = useOpenedFromList(search);
  const { items, folders } = useVault();
  const store = useVaultStore();
  const existing = items.find((candidate) => candidate.id === itemId);
  const liveAccounts = useMemo(
    () =>
      items.filter(
        (item): item is AccountItem =>
          item.kind === "account" && item.deletedAt === null,
      ),
    [items],
  );
  const initial = useSeededDraft(mode, existing, kindParam, search);

  const [draft, setDraft] = useState<VaultItem | null>(initial.item);
  const [reveal, setReveal] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(initial.error);
  const [pendingDeliveryId, setPendingDeliveryId] = useState<string>();
  const [issuanceKey, setIssuanceKey] = useState(() => crypto.randomUUID());

  // Reset before paint so input entered on arrival is not erased.
  useLayoutEffect(() => {
    setDraft(initial.item);
    setError(initial.error);
    setReveal(false);
    setPendingDeliveryId(undefined);
    setIssuanceKey(crypto.randomUUID());
  }, [initial]);

  const draftRef = useLatest(draft);
  const formRef = useRef<HTMLFormElement>(null);
  const batch = useBatchAdd(mode, formRef, renew);
  const persistRef = useRef<() => Promise<EditorPersistResult>>(async () => ({
    ok: false,
    message: "Nothing to edit",
  }));
  useEffect(
    () =>
      registerDraftSaver("vault-item-editor", async () => {
        const result = await persistRef.current();
        if (!result.ok) return false;
        reportGuideActivation("item.editor.save");
        formRef.current?.dispatchEvent(
          new Event("os-edit-committed", { bubbles: true }),
        );
        return true;
      }),
    [],
  );

  const patch = (changes: Partial<VaultItem>) =>
    setDraft((current) =>
      current ? overlapCast({ ...current, ...changes }) : current,
    );
  const path = useEditorPath(
    draft ?? { name: "", folderId: null },
    folders,
    patch,
    setError,
    initial.kept?.folder,
  );
  const selectedFolder = path.choices.find(
    (entry) => entry.id === draft?.folderId,
  );
  useKeptDraft(formRef, draftRef, useLatest(selectedFolder), initial, existing);
  useWebMcpLoginDraft(draft, folders, patch);
  const { Create, Suggestions } = useEditorContributions(draft?.kind);

  if (!draft) {
    return (
      <div className="detail">
        <div className="empty">
          <h2>Nothing to edit</h2>
          <EmptyTip tip="escBack" />
          <Link
            className="icon-btn"
            to="/vault"
            aria-label="Back to the vault"
            title="Back to the vault"
          >
            <IconChevronLeft size={17} />
          </Link>
        </div>
      </div>
    );
  }

  const changeType = (
    typeId: string,
    name?: string,
    folder: Folder | null = selectedFolder ?? null,
  ) => {
    path.stage(folder ?? undefined);
    setDraft({
      ...blankDraft(typeId, name ?? draft.name),
      folderId: folder?.id ?? null,
      notes: draft.notes,
    });
    setError(null);
    setReveal(false);
  };
  const onTypeChange =
    mode === "new" && kindParam === undefined ? changeType : undefined;

  // A drop is a one-time share, not an editable item.
  if (draft.kind === "drop") {
    if (mode === "new" && Create)
      return (
        <Create
          initialName={draft.name}
          initialFolder={selectedFolder}
          onTypeChange={onTypeChange}
        />
      );
    return (
      <div className="detail">
        <div className="empty">
          <h2>Drops cannot be edited</h2>
          <EmptyTip tip="escBack" />
          <Link
            className="icon-btn"
            to={`/vault/${draft.id}`}
            aria-label="Back to the drop"
            title="Back to the drop"
          >
            <IconChevronLeft size={17} />
          </Link>
        </div>
      </div>
    );
  }

  const draftTypeId = itemTypeId(draft);
  const typedDefinition =
    draft.kind === "typed" ? definitionFor(draft) : undefined;

  // A picked file names the draft after itself unless the person named it.
  const patchValue = (fieldId: string, value: FieldValue) =>
    setDraft((current) => {
      if (current === null || current.kind !== "typed") return current;
      const name = nameForPickedFile(current, fieldId, value) ?? current.name;
      return {
        ...current,
        name,
        values: { ...current.values, [fieldId]: value },
      };
    });

  persistRef.current = () => {
    const current = named(draftRef.current, mode, existing);
    if (!current || current.kind === "drop") {
      return Promise.resolve({ ok: false, message: "Nothing to edit" });
    }
    return persistEditorDraft({
      draft: current,
      existing,
      items,
      writer: store,
      locate: () => {
        const location = path.resolve();
        return {
          name: location.name.trim() ? location.name : current.name,
          folderId: location.folderId,
          folder: location.folder,
        };
      },
      pendingDeliveryId,
      issuanceKey,
      rememberIssued: (next, deliveryId) => {
        setPendingDeliveryId(deliveryId);
        setDraft(next);
      },
      clearDelivery: () => setPendingDeliveryId(undefined),
    });
  };

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const land = batch.begin();
    const current = named(draftRef.current, mode, existing);
    if (!current) return;
    // The no-backup note's key saves first, so leaving keeps the item.
    const then = takeSaveThen(formRef.current);
    const rejected = editorDraftError(current);
    if (rejected) {
      setError(rejected);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const result = await persistRef.current();
      if (!result.ok) {
        setError(result.message);
        return;
      }
      reportGuideActivation("item.editor.save");
      formRef.current?.dispatchEvent(
        new Event("os-edit-committed", { bubbles: true }),
      );
      land(draftTypeId, result, then, `/vault/${result.id}${fromList}`);
    } finally {
      setSaving(false);
    }
  }

  const saveVerb = editorSaveVerb(draft, mode, saving);

  return (
    <div className="detail">
      <form
        ref={formRef}
        className="editor"
        data-fresh-account={freshAccount(mode, initial, draft)}
        onSubmit={(event) => void onSubmit(event)}
      >
        <EditorTitle
          value={draft}
          folders={path.choices}
          onName={path.typed}
          onFolder={(folder) => path.select(folder ?? undefined)}
          onBlur={path.blur}
          typeId={draftTypeId}
          onTypeChange={onTypeChange}
          placeholder={namePlaceholder(draft)}
          focusName
          onPin={(favorite) => patch({ favorite })}
        />
        {mode === "new" && Suggestions ? (
          <Suggestions
            key={`${draftTypeId}:${draft.kind === "account" ? draft.uris[0]?.uri : ""}`}
            typeId={draftTypeId}
            website={draft.kind === "account" ? draft.uris[0]?.uri : undefined}
            onApply={(labels) => {
              patch({ name: labels.name });
              if (draft.kind === "account" || draft.kind === "passkey")
                patch({ username: labels.username });
              if (draft.kind === "typed" && acceptsDraftUsername(draftTypeId))
                patchValue("username", labels.username);
            }}
          />
        ) : null}
        {draft.kind === "account" ? (
          <AccountFields
            draft={draft}
            liveRoll={mode === "new"}
            onPatch={patch}
          />
        ) : null}

        {draft.kind === "credential" ? (
          <CredentialFields
            draft={draft}
            accounts={liveAccounts}
            liveRoll={mode === "new"}
            onPatch={patch}
          />
        ) : null}

        {draft.kind === "secret" ? (
          <SecretValueField
            value={draft.value}
            reveal={reveal}
            onReveal={() => setReveal((value) => !value)}
            onChange={(value) => patch({ value })}
          />
        ) : null}

        <NativeItemFields
          key={`native:${draft.id}`}
          draft={draft}
          onChange={patch}
        />

        {typedDefinition !== undefined && draft.kind === "typed" ? (
          <TypedFieldInputs
            definition={typedDefinition}
            typeId={draftTypeId}
            itemName={draft.name}
            values={draft.values}
            onChange={patchValue}
          />
        ) : null}

        {draft.kind === "typed" && typedDefinition === undefined ? (
          <p className="hint">Definition not installed.</p>
        ) : null}

        <EditorExtras key={draft.id} draft={draft} onChange={patch} />

        <FailureNotice
          id={`vault:item-editor:${draft.id}`}
          title="Item"
          message={error}
        />
        {mode === "new" ? <NoBackupNote busy={saving} /> : null}
        <BatchAddNote run={batch.run} items={items} />
        <EditorActions
          busy={saving}
          label={saveVerb}
          closeTo={mode === "edit" ? `/vault/${draft.id}${fromList}` : listPath}
          item={draft}
          onAnother={batch.start}
        />
      </form>
    </div>
  );
}
