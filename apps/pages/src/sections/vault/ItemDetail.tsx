import { type VaultItem, itemTypeId, typeLabel } from "@opensesame/vault-core";
import { useContext, useEffect, useState } from "react";
import { Link, useLocation, useParams } from "react-router";
import {
  ConcealedValue,
  CopyButton,
  FieldRow,
  RevealButton,
  useCopyFeedback,
} from "../../components/FieldRow.js";
import { IconChevronLeft } from "../../components/Icons.js";
import { StatusMark } from "../../components/StatusMark.js";
import { UpLink } from "../../components/UpLink.js";
import { useVault, useVaultStore } from "../../lib/vault/hooks.js";
import { useVaultList } from "../../lib/vault-list-path.js";
import { DeviceReset } from "./DeviceReset.js";
import { ItemAccess } from "./ItemAccess.js";
import { ItemFields } from "./ItemFields.js";
import { ItemGone } from "./ItemGone.js";
import { useItemShare } from "./ItemShare.js";
import { ItemTools } from "./ItemTools.js";
import { displayItemName } from "./item-name.js";
import { updateItemSecret } from "./item-secret-update.js";
import { RotationPanel } from "./RotationPanel.js";
import { useItemSharing } from "./use-shared-items.js";
import { VaultSetupTip, VaultTipContext } from "./VaultSetupTip.js";

function formatDate(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

function useItemControls(itemId: string | undefined) {
  const [revealed, setRevealed] = useState<Set<string>>(new Set());
  const [confirmPurge, setConfirmPurge] = useState(false);

  // biome-ignore lint/correctness/useExhaustiveDependencies: itemId is the trigger, not an input — a revealed secret must not survive a move to another item
  useEffect(() => {
    setRevealed(new Set());
    setConfirmPurge(false);
  }, [itemId]);

  const toggle = (key: string) =>
    setRevealed((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  return { revealed, toggle, confirmPurge, setConfirmPurge };
}

function deviceGuide(
  item: VaultItem,
  tomb: string,
  guest: boolean,
  sharing?: boolean,
) {
  if (guest || item.deletedAt !== null || sharing) return null;
  return <DeviceReset key={JSON.stringify([tomb, item.id])} item={item} />;
}

export function ItemDetail() {
  const { itemId } = useParams();
  const location = useLocation();
  const { listPath, backLabel } = useVaultList(location.search);
  const { items, folders, guest } = useVault();
  const store = useVaultStore();
  const tomb = store.activeTomb?.() ?? "";
  const { marks: sharedItems, state } = useItemSharing(tomb, items);
  const copying = useCopyFeedback();
  const { offer } = useContext(VaultTipContext);
  const { revealed, toggle, confirmPurge, setConfirmPurge } =
    useItemControls(itemId);

  const item = items.find((candidate) => candidate.id === itemId);
  const { tool: share, ceremony } = useItemShare(item, location.search);

  if (!item) return <ItemGone listPath={listPath} />;

  const incoming = sharedItems.get(item.id)?.incoming ?? [];
  const folder = folders.find((candidate) => candidate.id === item.folderId);
  const inTrash = item.deletedAt !== null;

  return (
    <div className="detail">
      <div className="detail__head">
        <UpLink
          pane="list"
          data-pane-close=""
          className="icon-btn detail__backbtn"
          aria-label={backLabel}
          title={backLabel}
          to={listPath}
        >
          <IconChevronLeft size={17} />
        </UpLink>
        <div className="detail__heading">
          <h1>{displayItemName(item) || "Untitled"}</h1>
          <div className="detail__meta">
            <span>{typeLabel(itemTypeId(item))}</span>
            {folder ? (
              <Link to={`/vault?folder=${encodeURIComponent(folder.id)}`}>
                {folder.name}
              </Link>
            ) : null}
            <span>Updated {formatDate(item.updatedAt)}</span>
            {incoming.length > 0 ? (
              <span className="detail__sharedby">
                Shared by {incoming.map((person) => person.name).join(", ")}
              </span>
            ) : null}
            {inTrash ? <StatusMark tone="warn" label="In trash" /> : null}
          </div>
        </div>
        <ItemTools
          item={item}
          listPath={listPath}
          confirmPurge={confirmPurge}
          onConfirmPurge={setConfirmPurge}
          share={share}
        />
      </div>

      {tomb ? (
        <ItemAccess
          key={JSON.stringify([tomb, item.id])}
          state={state}
          item={item}
        />
      ) : null}
      <ItemFields
        item={item}
        revealed={revealed}
        toggle={toggle}
        {...copying}
        onUpdateSecret={async (next) => {
          await updateItemSecret(item, next, store.saveItem);
          offer("updated");
        }}
      />
      {share?.open ? null : <VaultSetupTip item={item} />}
      {deviceGuide(item, tomb, guest, share?.open)}
      <RotationPanel item={item} scope={guest ? "" : tomb} />
      {ceremony}

      <ItemExtras
        item={item}
        revealed={revealed}
        toggle={toggle}
        copying={copying}
      />
      {confirmPurge ? (
        <p className="visually-hidden" role="alert">
          Press the trash button again to delete this item permanently. This
          cannot be undone.
        </p>
      ) : null}
    </div>
  );
}

function ItemExtras({
  item,
  revealed,
  toggle,
  copying,
}: {
  item: VaultItem;
  revealed: ReadonlySet<string>;
  toggle: (key: string) => void;
  copying: ReturnType<typeof useCopyFeedback>;
}) {
  const { copied, failed, copy } = copying;
  return (
    <>
      {item.fields.length > 0 ? (
        <section className="detail__group">
          <h2 className="detail__grouphead">Custom fields</h2>
          {item.fields.map((field) => (
            <FieldRow
              key={field.id}
              label={field.name || "Field"}
              actions={
                <>
                  {field.hidden ? (
                    <RevealButton
                      revealed={revealed.has(field.id)}
                      label={field.name}
                      onToggle={() => toggle(field.id)}
                    />
                  ) : null}
                  <CopyButton
                    value={field.value}
                    label={field.name}
                    fieldKey={field.id}
                    copied={copied}
                    failed={failed}
                    onCopy={copy}
                  />
                </>
              }
            >
              {field.hidden ? (
                <ConcealedValue
                  value={field.value}
                  label={field.name}
                  revealed={revealed.has(field.id)}
                />
              ) : (
                <span className="frow__value">{field.value}</span>
              )}
            </FieldRow>
          ))}
        </section>
      ) : null}

      {item.notes && item.kind !== "note" ? (
        <section className="detail__group">
          <h2 className="detail__grouphead">Notes</h2>
          <div className="frow">
            <p className="frow__notes">{item.notes}</p>
          </div>
        </section>
      ) : null}
    </>
  );
}
