/** The two standing notes on the unlock form: storage that will not last, and a lockout. */

import type { UnlockTabId } from "@opensesame/app-core/lib/vault/protection/unlock-protector-methods.js";
import type { VaultHeader } from "@opensesame/vault-core";
import type { Ref } from "react";
import { FailureNotice } from "../../components/FailureNotice.js";
import { IconArrowRight, IconPasskey } from "../../components/Icons.js";

/** A browser that keeps nothing across tabs. Said once, on the form, because it changes what is safe to store. */
export function DurabilityNote({ durable }: { durable: boolean }) {
  if (durable) return null;
  return (
    <output className="note note--warn">
      <span>
        This browser gives this app no persistent storage, so the vault will be
        gone when the tab closes — private windows and some embedded browsers do
        this. Do not put your only copy of anything in here.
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
        <p className="door__note">
          We can’t reset this for you. Only this{" "}
          {activeMethod === "passkey" ? "passkey" : "PIN"} opens your vault.
          Next, you can save a recovery key.
        </p>
      ) : header?.hint && activeMethod === "password" && !awaitingSecondStep ? (
        <p className="unlock__hint">
          <strong>Reminder:</strong> {header.hint}
        </p>
      ) : null}
      <DurabilityNote durable={durable} />
    </>
  );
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
          who just pressed Unlock is looking (ADR 0231). */}
      {(error ?? aside) ? (
        <p className="unlock__said">{error ?? aside}</p>
      ) : null}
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
