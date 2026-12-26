/** The small standing parts of the unlock form: its notes, and a method’s glyph. */

import type { UnlockTabId } from "@opensesame/app-core/lib/vault/protection/unlock-protector-methods.js";
import type { VaultHeader } from "@opensesame/vault-core";
import { type Ref, useState } from "react";
import { DeleteVaultSheet } from "../../components/DeleteVaultSheet.js";
import { FailureNotice } from "../../components/FailureNotice.js";
import { IconKey } from "../../components/IconKey.js";
import {
  IconArrowRight,
  IconLock,
  IconPasskey,
  IconSettings,
  IconShield,
} from "../../components/Icons.js";
import {
  VAULT_ELSEWHERE,
  turnsOnUsualFeatures,
} from "../setup/apply-configuration.js";
import { METHOD_LABEL, isCeremonyMethod } from "./labels.js";

/** A browser that keeps nothing across tabs. Said once, on the form, because it changes what is safe to store. */
export function DurabilityNote({ durable }: { durable: boolean }) {
  if (durable) return null;
  return (
    <output className="note note--warn">
      <span>
        This browser won’t keep your vault. It will be gone when you close this
        tab. This happens in private windows and inside some other apps. To keep
        a vault, open this page in a normal browser window.
      </span>
    </output>
  );
}

/** Too many wrong tries: how long until the next. */
export function LockoutNote({
  lockedFor,
  failedAttempts,
}: {
  lockedFor: number;
  failedAttempts: number;
}) {
  if (lockedFor <= 0) return null;
  return (
    <output className="note note--warn">
      <span>
        {failedAttempts} failed attempts. Try again in {lockedFor}s.
      </span>
    </output>
  );
}

/** Confirmation for a new device PIN. */
export function PinConfirmation({
  value,
  onChange,
  inputRef,
  reveal,
  disabled,
  mismatch,
  ready,
}: {
  value: string;
  onChange: (value: string) => void;
  inputRef: Ref<HTMLInputElement>;
  reveal: boolean;
  disabled: boolean;
  mismatch: boolean;
  ready: boolean;
}) {
  return (
    <div className="field">
      <label htmlFor="confirm">Confirm PIN</label>
      <input
        id="confirm"
        ref={inputRef}
        type={reveal ? "text" : "password"}
        inputMode="numeric"
        autoComplete="new-password"
        value={value}
        aria-invalid={mismatch ? true : undefined}
        aria-describedby={mismatch ? "confirm-pin-hint" : undefined}
        data-guide-pin-ready={ready}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      />
      {mismatch ? (
        <p id="confirm-pin-hint" className="hint" aria-live="polite">
          PINs do not match.
        </p>
      ) : null}
    </div>
  );
}

/** Said where a vault is made, unless the person chose the features first. */
export function UsualFeaturesNote() {
  return turnsOnUsualFeatures() ? (
    <p className="door__note">
      The usual features are turned on for you. Settings can change them.
    </p>
  ) : null;
}

/** What a new key means, or an old one's reminder, then the storage notice. */
export function FormNotes({
  firstRun,
  activeMethod,
  header,
  awaitingSecondStep,
  durable,
}: {
  firstRun: boolean;
  activeMethod: UnlockTabId;
  header: VaultHeader | null;
  awaitingSecondStep: boolean;
  durable: boolean;
}) {
  return (
    <>
      {firstRun ? (
        <>
          <p className="door__note">
            We can’t reset this for you. Only this passkey opens your vault.
            Next, you can save a recovery key.
          </p>
          <UsualFeaturesNote />
        </>
      ) : header?.hint && activeMethod === "password" && !awaitingSecondStep ? (
        <p className="unlock__hint">
          <strong>Reminder:</strong> {header.hint}
        </p>
      ) : null}
      <DurabilityNote durable={durable} />
    </>
  );
}

export const goToMyVaultDependencies = {
  reload: (): void => location.reload(),
};

/** The way on when another tab made the vault: this page starts again. */
export function GoToMyVault({ said }: { said: string | null | undefined }) {
  return said === VAULT_ELSEWHERE ? (
    <button
      type="button"
      className="unlock__switch"
      onClick={() => goToMyVaultDependencies.reload()}
    >
      Go to my vault
    </button>
  ) : null;
}

/** The notice, failure state and one submit action form one tutorial surface. */
export function SealActions({
  guideRef,
  buttonRef,
  error,
  aside,
  lockedFor,
  failedAttempts,
  disabled,
  busy,
  goVerb,
  ceremony,
  showAction,
  ...notes
}: Parameters<typeof FormNotes>[0] & {
  guideRef: Ref<HTMLDivElement> | undefined;
  buttonRef: Ref<HTMLButtonElement>;
  error: string | null;
  /** Why the form changed by itself; an error outranks it. */
  aside: string | null;
  lockedFor: number;
  failedAttempts: number;
  disabled: boolean;
  busy: boolean;
  goVerb: string;
  ceremony: boolean;
  showAction: boolean;
}) {
  return (
    <div className="unlock__seal-actions" ref={guideRef}>
      <FormNotes {...notes} />
      <FailureNotice id="unlock:error" title="Unlock" message={error} />
      {/* Beside the key it is about: the tray's bell is not where a person
          who just pressed Unlock is looking (ADR 0232). */}
      {(error ?? aside) ? (
        <p className="unlock__said">{error ?? aside}</p>
      ) : null}
      <GoToMyVault said={error} />
      <LockoutNote lockedFor={lockedFor} failedAttempts={failedAttempts} />
      {showAction ? (
        <div className="go-row">
          <button
            ref={buttonRef}
            type="submit"
            className="go"
            disabled={disabled}
            aria-busy={busy}
            aria-label={goVerb}
            title={goVerb}
          >
            {ceremony ? (
              <IconPasskey size={18} />
            ) : (
              <IconArrowRight size={18} />
            )}
          </button>
          <span className="go-verb" aria-hidden="true">
            {goVerb}
          </span>
        </div>
      ) : null}
    </div>
  );
}

export function UnlockSteps({
  awaitingSecondStep,
  authenticatorOnly,
}: {
  awaitingSecondStep: boolean;
  authenticatorOnly: boolean;
}) {
  return (
    <ol className="steps" aria-label="Unlock steps">
      <li
        className={
          awaitingSecondStep ? "steps__seg is-done" : "steps__seg is-now"
        }
      >
        <span className="steps__bar" />
        <span className="steps__label">1 · Key</span>
      </li>
      <li className={awaitingSecondStep ? "steps__seg is-now" : "steps__seg"}>
        <span className="steps__bar" />
        <span className="steps__label">
          {authenticatorOnly ? "2 · Authenticator code" : "2 · Code"}
        </span>
      </li>
    </ol>
  );
}

/**
 * A vault with an authenticator code but no passkey, PIN or password: a code can
 * only ever follow a key, so nothing here can open it. Said in the page, as a
 * plain line, rather than drawn as three tabs that all fail. It is guidance for
 * a standing condition with roads out (delete, or continue as a guest), not a
 * failed operation, so it never goes to the tray.
 */
export function NoPrimaryNote() {
  return (
    <p className="door__note">
      This vault has no password, passkey or PIN, so nothing here can open it.
    </p>
  );
}

type Host = Readonly<{
  reason?: string | undefined;
  fixUrl?: string | null | undefined;
}>;

/**
 * A locked password or PIN wrap cannot be opened. Replace destroys that
 * vault on this device and seals a new one with a passkey. One lede, not
 * an explainer: the button is the act. When this host cannot run a passkey,
 * the lede is not a dead end: the host road, or delete, is on the note.
 */
export function LegacyPasswordRecreateNote({
  confirmed,
  onConfirm,
  disabled,
  passkeyOk,
  host,
  onDelete,
}: {
  confirmed: boolean;
  onConfirm: () => void;
  disabled: boolean;
  passkeyOk: boolean;
  host?: Host;
  onDelete?: () => void;
}) {
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  return (
    <div className="legacy-recreate">
      <p className="door__lede legacy-recreate__line">
        Sealed with a password or PIN. Replacing it destroys this vault on
        this device.
      </p>
      {passkeyOk && !confirmed ? (
        <button
          type="button"
          className="plain-key"
          disabled={disabled}
          onClick={onConfirm}
        >
          Replace vault with passkey
        </button>
      ) : null}
      {!passkeyOk && host ? <PasskeyHostNote host={host} /> : null}
      {!passkeyOk && !host?.fixUrl && onDelete ? (
        <>
          <button
            type="button"
            className="unlock__switch"
            disabled={disabled}
            onClick={() => setConfirmingDelete(true)}
          >
            Delete this vault
          </button>
          {confirmingDelete ? (
            <DeleteVaultSheet
              label="This vault"
              busy={disabled}
              locked
              onDelete={() => {
                setConfirmingDelete(false);
                onDelete();
              }}
              onClose={() => setConfirmingDelete(false)}
            />
          ) : null}
        </>
      ) : null}
    </div>
  );
}

/** The glyph on an unlock method's tab: a key for a ceremony, a lock for a PIN. */
function MethodIcon({ id }: { id: UnlockTabId }) {
  if (isCeremonyMethod(id)) return <IconPasskey size={16} />;
  return id === "pin" ? <IconLock size={16} /> : <IconShield size={16} />;
}

/** This origin cannot run a passkey ceremony: say why, and the road that fixes it. */
export function PasskeyHostNote({ host }: { host: Host }) {
  return (
    <output className="note note--warn">
      <span>
        {host.reason}
        {host.fixUrl ? (
          <>
            {" "}
            {/* A button, same as the Settings twin's healPasskeyHost
                — the unlock screen was the one auth surface still
                repairing its environment through a raw anchor. */}
            <button
              type="button"
              className="unlock__switch"
              onClick={() => window.location.assign(host.fixUrl ?? "")}
            >
              Continue on localhost
            </button>{" "}
            (same vault data), then unlock with passkey.
          </>
        ) : (
          <> Open this app on a DNS hostname, then try again.</>
        )}
      </span>
    </output>
  );
}

/** Setup left no way to sign in: one sentence, and the road that fixes it. */
export function SignInConfigurationNote({
  shown,
  keyRef,
  onConfigure,
}: {
  shown: boolean;
  keyRef: Ref<HTMLButtonElement>;
  onConfigure: () => void;
}) {
  if (!shown) return null;
  return (
    <div className="note unlock__unset">
      <span>
        No sign-in provider is set up on this device yet. Your vault does not
        need one.
      </span>
      <IconKey
        label="Set up a sign-in provider"
        small
        keyRef={keyRef}
        onClick={onConfigure}
      >
        <IconSettings size={16} />
      </IconKey>
    </div>
  );
}

/** The keys this vault opens with, one tab each. */
export function MethodTabs({
  listRef,
  methods,
  active,
  disabled,
  tabRef,
  onPick,
}: {
  listRef: Ref<HTMLDivElement>;
  methods: readonly UnlockTabId[];
  active: UnlockTabId;
  /**
   * Locked out only, never busy: switching methods is how a person escapes a
   * blocking passkey prompt, so the tabs stay live while one is pending.
   */
  disabled: boolean;
  tabRef: (id: UnlockTabId) => Ref<HTMLButtonElement> | undefined;
  onPick: (id: UnlockTabId) => void;
}) {
  return (
    <div
      ref={listRef}
      className="unlock__methods"
      role="tablist"
      aria-label="Unlock method"
    >
      {methods.map((id) => (
        <button
          key={id}
          ref={tabRef(id)}
          type="button"
          role="tab"
          aria-selected={active === id}
          className={
            active === id
              ? "unlock__method unlock__method--active"
              : "unlock__method"
          }
          disabled={disabled}
          onClick={() => onPick(id)}
        >
          <MethodIcon id={id} />
          {METHOD_LABEL[id]}
        </button>
      ))}
    </div>
  );
}
