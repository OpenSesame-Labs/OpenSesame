import type {
  AccountItem,
  CredentialItem,
  LoginMethod,
} from "@opensesame/vault-core";
import { EmptyTip } from "../../components/EmptyTip.js";
import { methodTitle } from "./MethodPicker.js";
import {
  ApiKeyLines,
  AuthenticatorLines,
  OAuthLines,
  TokenLines,
} from "./OtherMethodEditors.js";
import { PasswordMethodEditor } from "./PasswordMethodEditor.js";

/**
 * A credential written on its own (ADR 0179): its lines are the ones an
 * account's login method draws, with no × because the item is the credential,
 * and one more row says which account it opens, or none.
 *
 * A password has no such row: one password may open many accounts, so the
 * password's own form never names one (ADR 0179 §2, amended). The form does not
 * touch `accountId`, so a password already bound to an account keeps it; a tip
 * under it says where the binding is made instead.
 */
export function CredentialFields({
  draft,
  accounts,
  liveRoll,
  onPatch,
}: {
  draft: CredentialItem;
  /** The live accounts it may be bound to. */
  accounts: readonly AccountItem[];
  liveRoll: boolean;
  onPatch: (changes: Partial<CredentialItem>) => void;
}) {
  const { method } = draft;
  const owner = accounts.find((account) => account.id === draft.accountId);
  const lines = {
    methods: [method],
    title: methodTitle([method], method),
    onChange: (next: LoginMethod) => onPatch({ method: next }),
  };
  return (
    <>
      <fieldset
        className="method"
        aria-label={`${lines.title} method`}
        data-method={method.id}
      >
        {method.type === "password" ? (
          <PasswordMethodEditor
            account={{
              id: draft.accountId ?? "",
              username: owner?.username ?? "",
            }}
            method={method}
            liveRoll={liveRoll}
            onEdit={lines.onChange}
          />
        ) : method.type === "api-key" ? (
          <ApiKeyLines {...lines} method={method} />
        ) : method.type === "token" ? (
          <TokenLines {...lines} method={method} />
        ) : method.type === "oauth" ? (
          <OAuthLines {...lines} method={method} />
        ) : (
          <AuthenticatorLines {...lines} method={method} />
        )}
      </fieldset>
      {method.type === "password" ? (
        <PasswordBindTip draft={draft} accounts={accounts} saved={!liveRoll} />
      ) : (
        <div className="field">
          <label htmlFor="credential-account">Account</label>
          <div className="editor__inline">
            <select
              id="credential-account"
              value={owner?.id ?? ""}
              onChange={(event) =>
                onPatch({ accountId: event.target.value || null })
              }
            >
              <option value="">None</option>
              {accounts.map((account) => (
                <option key={account.id} value={account.id}>
                  {account.name || "Untitled"}
                </option>
              ))}
            </select>
          </div>
        </div>
      )}
    </>
  );
}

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
function PasswordBindTip({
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
