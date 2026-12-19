import type { AccountItem, CredentialItem } from "@opensesame/vault-core";
import { EmptyTip } from "../../components/EmptyTip.js";

/**
 * The quiet tip under a password kept on its own: how it comes to open an
 * account. The password's form names no account (ADR 0179 §2, amended), so the
 * binding is made from the account's side, and this says where. It points and
 * never acts (ADR 0088): the account's `+` beside Login methods lists every
 * password kept on its own under its existing credentials.
 *
 * The tip is wrapped so it takes the editor's whole row: its own 42ch cap
 * would otherwise let the optional-field keys ride up beside it.
 *
 * A bound password says which account holds it. A password an earlier pepper
 * sealed is not offered to another account, so it draws no tip.
 */
export function PasswordBindTip({
  draft,
  accounts,
  saved,
}: {
  draft: CredentialItem;
  /** The live accounts it may be bound to. */
  accounts: readonly AccountItem[];
  /** False while the password is still a draft that has never been saved. */
  saved: boolean;
}) {
  const { method } = draft;
  if (method.type !== "password") return null;
  const owner = accounts.find((account) => account.id === draft.accountId);
  if (owner !== undefined) {
    return (
      <div>
        <EmptyTip keys={false}>
          Signs in to {owner.name || "an untitled account"}.
        </EmptyTip>
      </div>
    );
  }
  if (draft.accountId !== null || method.sealed) return null;
  const save = saved ? "" : "save it, then ";
  const reach = accounts.length > 0 ? "open an account" : "add an account";
  return (
    <div>
      <EmptyTip keys={false}>
        To sign in with this password, {save}
        {reach}, press + beside Login methods and pick it there.
      </EmptyTip>
    </div>
  );
}
