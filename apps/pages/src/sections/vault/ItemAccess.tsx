import { ALL_USERS_GROUP } from "@opensesame/app-core/lib/local-groups.js";
import { assertAccessCapability } from "@opensesame/app-core/lib/local-rbac.js";
import { revokeLocalShare } from "@opensesame/app-core/lib/local-share-grants.js";
import { policyLabel } from "@opensesame/app-core/lib/local-share-grants-approvals.js";
import type { VaultItem } from "@opensesame/vault-core";
import {
  type ReactNode,
  type Ref,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { FailureNotice } from "../../components/FailureNotice.js";
import { IconKey } from "../../components/IconKey.js";
import { IconCheck, IconTrash, IconX } from "../../components/Icons.js";
import { type SharingState, targetIds } from "./use-shared-items.js";

type Grant = SharingState["grants"][number];

/**
 * Whether this person may revoke here, or undefined until the check answers.
 * Refreshing the ledger does not change who is confirming. The write still
 * checks manage_grants under the ledger lock.
 */
function useCanRevoke(
  state: SharingState | null | undefined,
  itemId: string,
  disarm: () => void,
): boolean | undefined {
  const scopeKey = state
    ? JSON.stringify([state.tomb, state.actorId, itemId])
    : undefined;
  const [answer, setAnswer] = useState<{ scope?: string; allowed: boolean }>();
  const canRevoke =
    scopeKey !== undefined && answer?.scope === scopeKey
      ? answer.allowed
      : undefined;
  useEffect(() => {
    let live = true;
    if (state)
      void assertAccessCapability(state.tomb, "manage_grants")
        .then(() => {
          if (live) setAnswer({ scope: scopeKey, allowed: true });
        })
        .catch(() => {
          if (live) {
            setAnswer({ scope: scopeKey, allowed: false });
            disarm();
          }
        });
    return () => {
      live = false;
    };
  }, [state, scopeKey, disarm]);
  useEffect(() => {
    if (!canRevoke) disarm();
  }, [canRevoke, disarm]);
  return canRevoke;
}

export function ItemAccess({
  state,
  item,
}: {
  state: SharingState | null | undefined;
  item: VaultItem;
}) {
  const summary = useRef<HTMLElement>(null);
  const focusTarget = useRef("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const disarm = useCallback(() => setConfirm(""), []);
  const canRevoke = useCanRevoke(state, item.id, disarm);

  if (!state)
    return (
      <output>
        {state === null
          ? "Could not load sharing permissions."
          : "Checking sharing permissions…"}
      </output>
    );
  const { tomb, grants } = state;
  const rows = grants.filter((share) =>
    targetIds(tomb, share, [item]).includes(item.id),
  );
  function restoreFocus(id: string) {
    return (node: HTMLButtonElement | null) => {
      if (node && focusTarget.current === id) {
        node.focus();
        focusTarget.current = "";
      }
    };
  }
  function arm(id: string, armed: boolean) {
    focusTarget.current = id;
    setConfirm(armed ? id : "");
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
      {rows.length && canRevoke === false ? (
        <p>Only operators can revoke permissions.</p>
      ) : null}
      {rows.map((share) => (
        <PermissionRow key={share.id} share={share} state={state}>
          {canRevoke ? (
            <RevokeKeys
              share={share}
              name={nameOf(state, share.principalId)}
              armed={confirm === share.id}
              busy={busy}
              keyRef={restoreFocus(share.id)}
              onArm={(armed) => arm(share.id, armed)}
              onRevoke={() => void revoke(share.id)}
            />
          ) : null}
        </PermissionRow>
      ))}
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

function nameOf({ names }: SharingState, id: string): string {
  return id === ALL_USERS_GROUP.id
    ? ALL_USERS_GROUP.name
    : (names.get(id) ?? id);
}

function PermissionRow({
  share,
  state,
  children,
}: {
  share: Grant;
  state: SharingState;
  children: ReactNode;
}) {
  const scope = share.resourceKind;
  return (
    <section className="detail__group">
      <strong>
        {nameOf(state, share.principalId)}
        {share.principalId === state.actorId ? " (you)" : ""}
      </strong>
      {state.names.has(share.principalId) ? (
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
          ? `Granted by ${nameOf(state, share.issuedBy)}`
          : "Grantor unknown"}{" "}
        · Expires {new Date(share.expiresAt).toLocaleString()}
      </div>
      {children}
    </section>
  );
}

function RevokeKeys({
  share,
  name,
  armed,
  busy,
  keyRef,
  onArm,
  onRevoke,
}: {
  share: Grant;
  name: string;
  armed: boolean;
  busy: boolean;
  keyRef: Ref<HTMLButtonElement>;
  onArm: (armed: boolean) => void;
  onRevoke: () => void;
}) {
  if (!armed)
    return (
      <IconKey
        small
        label="Revoke"
        keyRef={keyRef}
        disabled={busy}
        onClick={() => onArm(true)}
      >
        <IconTrash size={16} />
      </IconKey>
    );
  const scope = share.resourceKind;
  return (
    <>
      <p>
        Remove this permission for {name} from{" "}
        {scope === "item" ? "this item" : `every item in this ${scope}`}? Other
        permissions will remain.
      </p>
      <IconKey
        small
        label="Confirm revoke"
        keyRef={keyRef}
        armed
        disabled={busy}
        onClick={onRevoke}
      >
        <IconCheck size={16} />
      </IconKey>
      <IconKey
        small
        label="Cancel"
        disabled={busy}
        onClick={() => onArm(false)}
      >
        <IconX size={16} />
      </IconKey>
    </>
  );
}
