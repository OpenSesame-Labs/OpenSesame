import { ALL_USERS_GROUP } from "@opensesame/app-core/lib/local-groups.js";
import { assertAccessCapability } from "@opensesame/app-core/lib/local-rbac.js";
import { revokeLocalShare } from "@opensesame/app-core/lib/local-share-grants.js";
import { policyLabel } from "@opensesame/app-core/lib/local-share-grants-approvals.js";
import type { VaultItem } from "@opensesame/vault-core";
import { useEffect, useRef, useState } from "react";
import { FailureNotice } from "../../components/FailureNotice.js";
import { IconKey } from "../../components/IconKey.js";
import { IconCheck, IconTrash, IconX } from "../../components/Icons.js";
import { type SharingState, targetIds } from "./use-shared-items.js";

export function ItemAccess({
  state,
  item,
}: {
  state: SharingState | null | undefined;
  item: VaultItem;
}) {
  // Refreshing the ledger does not change who is confirming. The write
  // still checks manage_grants under the ledger lock.
  const scopeKey = state
    ? JSON.stringify([state.tomb, state.actorId, item.id])
    : undefined;
  const [allowed, setAllowed] = useState<string>();
  const canRevoke = scopeKey !== undefined && allowed === scopeKey;
  const summary = useRef<HTMLElement>(null);
  const focusTarget = useRef("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    if (state)
      void assertAccessCapability(state.tomb, "manage_grants")
        .then(() => {
          if (live) setAllowed(scopeKey);
        })
        .catch(() => {
          if (live) {
            setAllowed(undefined);
            setConfirm("");
          }
        });
    return () => {
      live = false;
    };
  }, [state, scopeKey]);
  useEffect(() => {
    if (!canRevoke) setConfirm("");
  }, [canRevoke]);

  if (!state)
    return (
      <output>
        {state === null
          ? "Could not load sharing permissions."
          : "Checking sharing permissions…"}
      </output>
    );
  const { tomb, grants, names, actorId } = state;
  const rows = grants.filter((share) =>
    targetIds(tomb, share, [item]).includes(item.id),
  );
  const nameOf = (id: string) =>
    id === ALL_USERS_GROUP.id ? ALL_USERS_GROUP.name : (names.get(id) ?? id);
  function restoreFocus(id: string) {
    return (node: HTMLButtonElement | null) => {
      if (node && focusTarget.current === id) {
        node.focus();
        focusTarget.current = "";
      }
    };
  }
  async function revoke(id: string) {
    setBusy(true);
    setFailed(false);
    try {
      await revokeLocalShare(tomb, id);
    } catch {
      setFailed(true);
    } finally {
      summary.current?.focus();
      setBusy(false);
      setConfirm("");
    }
  }
  return (
    <details
      className="detail__group"
      onToggle={(event) => {
        if (!event.currentTarget.open) setConfirm("");
      }}
    >
      <summary ref={summary}>
        Manage access ·{" "}
        {rows.length
          ? `${rows.length} active ${rows.length === 1 ? "permission" : "permissions"}`
          : "No active local permissions"}
      </summary>
      {rows.length && !canRevoke ? (
        <p>Only operators can revoke permissions.</p>
      ) : null}
      {rows.map((share) => {
        const name = nameOf(share.principalId);
        const scope = share.resourceKind;
        return (
          <section key={share.id} className="detail__group">
            <strong>
              {name}
              {share.principalId === actorId ? " (you)" : ""}
            </strong>
            {names.has(share.principalId) ? (
              <div>
                <code>{share.principalId}</code>
              </div>
            ) : null}
            <div>
              {policyLabel(scope, share.policy)} ·{" "}
              {scope === "item"
                ? "This item"
                : `Entire ${scope} · ${share.resourceLabel}`}
            </div>
            <div>
              {share.issuedBy
                ? `Granted by ${nameOf(share.issuedBy)}`
                : "Grantor unknown"}{" "}
              · Expires {new Date(share.expiresAt).toLocaleString()}
            </div>
            {canRevoke ? (
              confirm === share.id ? (
                <>
                  <p>
                    Remove this permission for {name} from{" "}
                    {scope === "item"
                      ? "this item"
                      : `every item in this ${scope}`}
                    ? Other permissions will remain.
                  </p>
                  <IconKey
                    small
                    label="Confirm revoke"
                    keyRef={restoreFocus(share.id)}
                    armed
                    disabled={busy}
                    onClick={() => void revoke(share.id)}
                  >
                    <IconCheck size={16} />
                  </IconKey>
                  <IconKey
                    small
                    label="Cancel"
                    disabled={busy}
                    onClick={() => {
                      focusTarget.current = share.id;
                      setConfirm("");
                    }}
                  >
                    <IconX size={16} />
                  </IconKey>
                </>
              ) : (
                <IconKey
                  small
                  label="Revoke"
                  keyRef={restoreFocus(share.id)}
                  disabled={busy}
                  onClick={() => {
                    focusTarget.current = share.id;
                    setConfirm(share.id);
                  }}
                >
                  <IconTrash size={16} />
                </IconKey>
              )
            ) : null}
          </section>
        );
      })}
      {failed ? (
        <FailureNotice
          id="item-access-revoke"
          title="Could not revoke this permission"
          message="Check access and try again."
        />
      ) : null}
    </details>
  );
}
