import { packsNeeded } from "@opensesame/app-core/lib/type-packs/requires.js";
import { isPackOn } from "@opensesame/app-core/lib/type-packs/state.js";
import { replaceAccountPasswordMethod } from "@opensesame/app-core/lib/vault/account-single-password.js";
import {
  type AccountItem,
  type CredentialItem,
  LOGIN_METHOD_TYPES,
  type LoginMethod,
  type LoginMethodType,
  type PasswordMethod,
  credentialTypeId,
} from "@opensesame/vault-core";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { usePackSnapshot } from "../../bindings/type-packs.js";
import { IconPlus } from "../../components/Icons.js";
import { useVault } from "../../lib/vault/hooks.js";
import {
  bindableCredentials,
  credentialPackSeams,
  editorLivePassword,
} from "./account-secrets.js";
import { focusFieldWithoutJitter } from "./focus-field-without-jitter.js";
import { MethodPicker, methodTitle, newMethod } from "./MethodPicker.js";
import {
  ApiKeyLines,
  AuthenticatorLines,
  OAuthLines,
  TokenLines,
} from "./OtherMethodEditors.js";
import { PasswordMethodEditor } from "./PasswordMethodEditor.js";

/** One login method's lines: each value on a line of its own, the × on the first. */
function MethodLines({
  account,
  method,
  liveRoll,
  onReplace,
  onRemove,
}: {
  account: AccountItem;
  method: LoginMethod;
  liveRoll: boolean;
  onReplace: (next: LoginMethod) => void;
  onRemove: (method: LoginMethod) => void;
}) {
  const title = methodTitle(account.methods, method);
  const lines = {
    methods: account.methods,
    title,
    onRemove: () => onRemove(method),
  };
  return (
    <fieldset
      className="method"
      aria-label={`${title} method`}
      data-method={method.id}
    >
      {method.type === "password" ? (
        <PasswordMethodEditor
          account={account}
          method={method}
          liveRoll={liveRoll}
          onEdit={onReplace}
          onRemove={lines.onRemove}
        />
      ) : method.type === "api-key" ? (
        <ApiKeyLines {...lines} method={method} onChange={onReplace} />
      ) : method.type === "token" ? (
        <TokenLines {...lines} method={method} onChange={onReplace} />
      ) : method.type === "oauth" ? (
        <OAuthLines {...lines} method={method} onChange={onReplace} />
      ) : (
        <AuthenticatorLines {...lines} method={method} onChange={onReplace} />
      )}
    </fieldset>
  );
}

/**
 * Install a credential type for the draft that chose it, and give back every
 * type the draft switched on when the account is abandoned. An account that is
 * saved holds items of the type, which the vault refuses to give back.
 */
function useDraftPacks(packs: ReturnType<typeof usePackSnapshot>) {
  const switchedOn = useRef(new Set<string>());
  useEffect(() => {
    const mine = switchedOn.current;
    return () => void credentialPackSeams.release([...mine].reverse());
  }, []);
  return (id: string) => {
    if (isPackOn(id, packs)) return;
    for (const pack of [id, ...packsNeeded(id)])
      if (!isPackOn(pack, packs)) switchedOn.current.add(pack);
    credentialPackSeams.enable(id);
  };
}

/**
 * The account's login methods: a heading whose `+` opens the choice of a new
 * method of any type or an existing credential to bind, then each method's
 * lines in order. An account may hold none, so every one can go. The `+` is
 * always there: a type the vault has not switched on is switched on by being
 * chosen (ADR 0165, ADR 0179), so there is no account that cannot take a
 * credential.
 */
export function AccountMethods({
  account,
  liveRoll,
  onMethods,
}: {
  account: AccountItem;
  liveRoll: boolean;
  onMethods: (methods: LoginMethod[]) => void;
}) {
  const [picking, setPicking] = useState(false);
  const landing = useRef<string | null>(null);
  const packs = usePackSnapshot();
  const { items } = useVault();
  const { methods } = account;
  // The row a person can edit. A blank canonical slot shows the extra that
  // still holds plaintext, so that secret can be seen and kept. A missing
  // canonical id falls back to the first password. Hidden extras are not that
  // row, so they do not block adding a password when nothing is on screen.
  const primaryPassword = editorLivePassword(account);
  const hasPassword = primaryPassword !== undefined;
  const visibleMethods = methods.filter(
    (method) => method.type !== "password" || method.id === primaryPassword?.id,
  );
  const pickableTypes = LOGIN_METHOD_TYPES.filter(
    (type) => !(type === "password" && hasPassword),
  );
  const existing = bindableCredentials(items, methods).filter(
    (credential) => !(hasPassword && credential.method.type === "password"),
  );
  const opener = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const claimPack = useDraftPacks(packs);
  // Same commit as the new block: a passive effect focuses a frame late, and
  // iOS scrolls to the block before it has its height. Keep the id when the
  // row is not mounted yet so the next layout pass can focus it.
  useLayoutEffect(() => {
    const id = landing.current;
    if (id === null) return;
    const blocks = list.current?.querySelectorAll<HTMLElement>("[data-method]");
    for (const candidate of blocks ?? []) {
      if (candidate.dataset.method !== id || !candidate.isConnected) continue;
      const field = candidate.querySelector<HTMLElement>(
        "input, select, textarea",
      );
      if (field === null || !field.isConnected) return;
      landing.current = null;
      focusFieldWithoutJitter(field);
      return;
    }
  });

  const replace = (next: LoginMethod) => {
    // Editing the live password keeps any older password methods on the draft
    // until save collapses them and records their history. Adding or binding
    // a password replaces the live one so a second is never appended.
    onMethods(methods.map((entry) => (entry.id === next.id ? next : entry)));
  };
  const add = (type: LoginMethodType) => {
    // A type that is off is installed by being chosen, for this draft only; the
    // vault keeps it when the account is saved with a credential of it.
    claimPack(credentialTypeId(type));
    const made = newMethod(account, type);
    landing.current = made.id;
    if (type === "password") {
      onMethods(
        replaceAccountPasswordMethod(account, made as PasswordMethod).methods,
      );
    } else {
      onMethods([...methods, made]);
    }
    setPicking(false);
  };
  const bind = (credential: CredentialItem) => {
    landing.current = credential.method.id;
    if (credential.method.type === "password") {
      onMethods(
        replaceAccountPasswordMethod(account, credential.method).methods,
      );
    } else {
      onMethods([...methods, credential.method]);
    }
    setPicking(false);
  };
  const remove = (method: LoginMethod) => {
    onMethods(methods.filter((entry) => entry.id !== method.id));
  };

  return (
    <>
      <div className="field method__group">
        <span className="label editor__grouplabel">
          Login methods
          <button
            ref={opener}
            type="button"
            className="icon-btn icon-btn--sm"
            aria-label="Add login method"
            title="Add login method"
            aria-expanded={picking}
            onClick={() => setPicking((open) => !open)}
          >
            <IconPlus size={15} />
          </button>
        </span>
        {picking ? (
          <MethodPicker
            opener={opener}
            types={pickableTypes}
            existing={existing}
            onPick={add}
            onBind={bind}
            onClose={() => setPicking(false)}
          />
        ) : null}
      </div>
      <div ref={list} className="method__list">
        {visibleMethods.map((method) => (
          <MethodLines
            key={method.id}
            account={account}
            method={method}
            liveRoll={liveRoll}
            onReplace={replace}
            onRemove={remove}
          />
        ))}
      </div>
    </>
  );
}
