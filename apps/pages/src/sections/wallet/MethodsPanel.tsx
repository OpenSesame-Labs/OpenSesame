/** Payment methods preview the vault record, with the same concealed fields. */
import { listBudgetRows } from "@opensesame/app-core/lib/spending-ledger.js";
import {
  assignInstrumentBudget,
  budgetIdForInstrument,
} from "@opensesame/app-core/lib/wallet-assignments.js";
import {
  listPaymentInstruments,
  paymentInstrumentKindLabel,
} from "@opensesame/app-core/lib/wallet-instruments.js";
import { type VaultItem, itemTypeId } from "@opensesame/vault-core";
import { useState } from "react";
import { Link, useLocation } from "react-router";
import { FieldRow, useCopyFeedback } from "../../components/FieldRow.js";
import { IconPlus, IconRefresh } from "../../components/Icons.js";
import { RecordWorkspace } from "../../components/RecordWorkspace.js";
import { useVault, useVaultStore } from "../../lib/vault/hooks.js";
import { ItemExtras } from "../vault/ItemExtras.js";
import { ItemFields } from "../vault/ItemFields.js";
import { ItemTools } from "../vault/ItemTools.js";
import { updateItemSecret } from "../vault/item-secret-update.js";
import {
  useWalletRecords,
  walletRecordId,
  walletRecordPath,
  walletRecordsChanged,
} from "./records.js";

const LIST_PATH = "/wallet/methods";

function MethodDetail({ item }: { item: VaultItem }) {
  const store = useVaultStore();
  const [confirmPurge, setConfirmPurge] = useState(false);
  const [revealed, setRevealed] = useState<Set<string>>(new Set());
  const copying = useCopyFeedback();
  const { copied, failed, copy } = copying;
  const budgets = listBudgetRows();
  const budgetId = budgetIdForInstrument(item.id);
  const toggle = (key: string) =>
    setRevealed((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  return (
    <div className="detail">
      <div className="detail__head">
        <div className="detail__heading">
          <h1>{item.name}</h1>
          <div className="detail__meta">{paymentInstrumentKindLabel(item)}</div>
        </div>
        <ItemTools
          item={item}
          listPath={LIST_PATH}
          confirmPurge={confirmPurge}
          onConfirmPurge={setConfirmPurge}
        />
      </div>
      <ItemFields
        item={item}
        revealed={revealed}
        toggle={toggle}
        copied={copied}
        failed={failed}
        copy={copy}
        onUpdateSecret={(next) => updateItemSecret(item, next, store.saveItem)}
      />
      <ItemExtras
        item={item}
        revealed={revealed}
        toggle={toggle}
        copying={copying}
      />
      {budgets.length || budgetId ? (
        <section className="detail__group">
          <h2 className="detail__grouphead">Budget</h2>
          <FieldRow label="Budget">
            <select
              aria-label={`Budget for ${item.name}`}
              value={budgetId ?? ""}
              onChange={(event) => {
                assignInstrumentBudget(item.id, event.target.value || null);
                walletRecordsChanged();
              }}
            >
              <option value="">None</option>
              {budgets.map((budget) => (
                <option key={budget.nodeId} value={budget.nodeId}>
                  {budget.label}
                </option>
              ))}
            </select>
          </FieldRow>
        </section>
      ) : null}
      <section className="detail__group">
        <h2 className="detail__grouphead">Vault</h2>
        <FieldRow label="Item">
          <Link to={`/vault/${item.id}`}>{item.name}</Link>
        </FieldRow>
      </section>
    </div>
  );
}

export function MethodsPanel() {
  useWalletRecords();
  const { items } = useVault();
  const { hash } = useLocation();
  const rows = listPaymentInstruments(items);
  const selectedId = walletRecordId(hash);
  const selected = rows.find((item) => item.id === selectedId);
  return (
    <RecordWorkspace
      section="Wallet"
      title="Payment methods"
      rootPath="/wallet"
      listPath={LIST_PATH}
      rows={rows.map((item) => ({
        id: item.id,
        label: item.name,
        extension: itemTypeId(item),
        to: walletRecordPath(LIST_PATH, item.id),
      }))}
      selectedId={selectedId}
      commands={
        <>
          <Link
            className="icon-btn icon-btn--sm"
            to="/vault/new/card"
            aria-label="Add card"
            title="Add card"
          >
            <IconPlus size={15} />
          </Link>
          <button
            type="button"
            className="icon-btn icon-btn--sm"
            onClick={walletRecordsChanged}
            aria-label="Reload payment methods"
            title="Reload payment methods"
          >
            <IconRefresh size={15} />
          </button>
        </>
      }
    >
      {selected ? <MethodDetail key={selected.id} item={selected} /> : null}
    </RecordWorkspace>
  );
}
