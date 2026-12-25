import { updateLocalAccountPasswordMethod } from "@opensesame/app-core/lib/vault/account-password-write.js";
import { primaryPasswordMethod } from "@opensesame/app-core/lib/vault/account-single-password.js";
import {
  type AccountItem,
  type PasswordMethod,
  methodsOfType,
  passwordMethod,
} from "@opensesame/vault-core";
import { useEffect, useState } from "react";
import { CopyButton, FieldRow } from "../../components/FieldRow.js";
import { useVault } from "../../lib/vault/hooks.js";
import { useGuideTarget } from "../../tutorial/registry/react.jsx";
import type { MethodRowPorts } from "./AccountMethodRows.js";
import { AccountWebsiteRows } from "./AccountWebsiteRows.js";
import { MethodRow } from "./MethodRow.js";

function formatDate(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

type Ports = {
  revealed: Set<string>;
  toggle: (key: string) => void;
  copied: string | null;
  failed: string | null;
  copy: (key: string, value: string) => Promise<void>;
};

/** One row group per login method, in the account's order. */
function MethodRows({
  item,
  ports,
  onSave,
}: {
  item: AccountItem;
  ports: MethodRowPorts;
  onSave: (method: PasswordMethod) => Promise<void>;
}) {
  // The live password is the canonical method, matching the editor. The
  // tutorials point at that row's copy key, one target.
  const primary = primaryPasswordMethod(item) ?? passwordMethod(item);
  const displayMethods = item.methods.filter(
    (method) => method.type !== "password" || method.id === primary?.id,
  );
  return displayMethods.map((method) => (
    <MethodRow
      key={method.id}
      account={item}
      method={method}
      methods={item.methods}
      ports={ports}
      guide={primary !== undefined && method.id === primary.id}
      onSave={onSave}
    />
  ));
}

/** An account: who it is, one row group per login method, and the sites it lives at. */
export function AccountDetail({
  item,
  revealed,
  toggle,
  copied,
  failed,
  copy,
}: { item: AccountItem } & Ports) {
  const { tomb } = useVault();
  const usernameRef = useGuideTarget<HTMLButtonElement>("item.copy-username");
  const ports = { name: item.name, revealed, toggle, copied, failed, copy };
  const firstPassword = primaryPasswordMethod(item) ?? passwordMethod(item);
  const extraPasswords = methodsOfType(item, "password").filter(
    (method) => method.id !== firstPassword?.id,
  );
  const [older, setOlder] = useState({ id: item.id, open: false });
  // Reset after commit when the open account changes. Deriving `showOlder`
  // from the id keeps the list collapsed on the render that swaps accounts;
  // the effect drops a stale open flag so returning to this account stays shut.
  useEffect(() => {
    setOlder((current) =>
      current.id === item.id && !current.open
        ? current
        : { id: item.id, open: false },
    );
  }, [item.id]);
  const showOlder = older.id === item.id && older.open;
  const passwordChanged = firstPassword
    ? formatDate(firstPassword.changedAt)
    : null;

  const saveMethod = async (next: PasswordMethod) => {
    try {
      if (!tomb) throw new Error("The vault is unavailable.");
      await updateLocalAccountPasswordMethod(tomb, item, next);
    } catch {
      throw new Error(
        "Password write is unverified. Do not retry automatically.",
      );
    }
  };

  return (
    <>
      <section className="detail__group">
        <h2 className="detail__grouphead">Credentials</h2>
        {item.username ? (
          <FieldRow
            label="Username / ID"
            actions={
              <CopyButton
                value={item.username}
                label="username"
                fieldKey="username"
                copied={copied}
                failed={failed}
                onCopy={copy}
                guideRef={usernameRef}
              />
            }
          >
            <span className="frow__value">{item.username}</span>
          </FieldRow>
        ) : null}
        <MethodRows item={item} ports={ports} onSave={saveMethod} />
        {extraPasswords.length > 0 ? (
          <div className="detail__older-passwords">
            <button
              type="button"
              className="btn btn--sm btn--ghost"
              aria-expanded={showOlder}
              onClick={() => setOlder({ id: item.id, open: !showOlder })}
            >
              {showOlder ? "Hide" : "Show"} older passwords (
              {extraPasswords.length})
            </button>
            {showOlder
              ? extraPasswords.map((method) => (
                  <MethodRow
                    key={method.id}
                    account={item}
                    method={method}
                    methods={item.methods}
                    ports={ports}
                    guide={false}
                    onSave={saveMethod}
                  />
                ))
              : null}
          </div>
        ) : null}
      </section>

      <AccountWebsiteRows item={item} copying={{ copied, failed, copy }} />

      {passwordChanged && passwordChanged !== formatDate(item.updatedAt) ? (
        <p className="hint">Password last changed {passwordChanged}.</p>
      ) : null}
    </>
  );
}
