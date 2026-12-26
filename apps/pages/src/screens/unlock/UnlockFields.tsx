/**
 * The unlock form's method controls: the passkey choice, the field the active
 * method types into, and the confirmation a first-run PIN asks for. Each is
 * drawn only for a method the screen actually has.
 */

import type { PasskeyAttachment } from "@opensesame/app-core/lib/vault/protection/adapters/webauthn-prf-ceremony.js";
import type { UnlockTabId } from "@opensesame/app-core/lib/vault/protection/unlock-protector-methods.js";
import {
  MAX_PIN_LENGTH,
  MIN_PIN_LENGTH,
} from "@opensesame/app-core/lib/vault/unlock-methods.js";
import type { WebauthnHostCheck } from "@opensesame/app-core/lib/vault/webauthn-host.js";
import type { ReactElement, Ref } from "react";
import { IconEye, IconEyeOff } from "../../components/Icons.js";
import { PasskeyChoice } from "./PasskeyChoice.js";
import { PinConfirmation } from "./PinConfirmation.js";
import { ProtectorField } from "./ProtectorField.js";

export type PinFieldState = {
  readonly shown: boolean;
  /** A first run is sealing with this PIN: its policy gates Next and Save. */
  readonly sealing: boolean;
  readonly awaitingPasskeyDuressCode: boolean;
  readonly value: string;
  /** The policy problem to show, once something was typed. */
  readonly problem: string | null;
  /** The typed PIN meets the policy (false while nothing is typed). */
  readonly policyMet: boolean;
  readonly confirm: string;
  readonly busy: boolean;
  readonly lockedFor: number;
  readonly bind: (element: HTMLInputElement | null) => void;
  readonly confirmRef: Ref<HTMLInputElement>;
  readonly onValue: (value: string) => void;
  readonly onConfirm: (value: string) => void;
};

/** The PIN field: a returning vault's key, a first run's new one, or a duress code. */
function PinField({
  pin,
  reveal,
}: {
  pin: PinFieldState;
  reveal: boolean;
}): ReactElement | null {
  if (!pin.shown) return null;
  const label = pin.awaitingPasskeyDuressCode
    ? "Code"
    : pin.sealing
      ? "Device PIN"
      : "PIN";
  const ready = pin.policyMet ? "true" : "false";
  return (
    <div className="field">
      <label htmlFor="unlock-pin">{label}</label>
      <input
        id="unlock-pin"
        ref={pin.bind}
        type={reveal ? "text" : "password"}
        inputMode="numeric"
        autoComplete={pin.sealing ? "new-password" : "one-time-code"}
        value={pin.value}
        title={
          pin.sealing
            ? `${MIN_PIN_LENGTH}–${MAX_PIN_LENGTH} characters, no spaces. Do not use the same character throughout or a sequence of digits.`
            : undefined
        }
        aria-invalid={pin.problem ? true : undefined}
        aria-describedby={pin.problem ? "unlock-pin-hint" : undefined}
        data-guide-pin-ready={pin.sealing ? pin.policyMet : undefined}
        {...(pin.sealing ? { "data-guide-text-ready": ready } : {})}
        disabled={pin.busy || pin.lockedFor > 0}
        onChange={(event) => pin.onValue(event.target.value)}
      />
      {pin.problem ? (
        <p id="unlock-pin-hint" className="hint" aria-live="polite">
          {pin.problem}
        </p>
      ) : null}
    </div>
  );
}

/** A returning vault's password, beside its reveal key. */
function PasswordField({
  password,
  disabled,
  reveal,
  onReveal,
  bind,
  onPassword,
}: {
  password: string;
  disabled: boolean;
  reveal: boolean;
  onReveal: () => void;
  bind: (element: HTMLInputElement | null) => void;
  onPassword: (value: string) => void;
}): ReactElement {
  return (
    <div className="field">
      <label htmlFor="master">Password</label>
      <div className="unlock__reveal">
        <input
          id="master"
          ref={bind}
          type={reveal ? "text" : "password"}
          autoComplete="current-password"
          value={password}
          disabled={disabled}
          onChange={(event) => onPassword(event.target.value)}
        />
        <button
          type="button"
          className="icon-btn"
          onClick={onReveal}
          aria-label={reveal ? "Hide password" : "Show password"}
        >
          {reveal ? <IconEyeOff size={18} /> : <IconEye size={18} />}
        </button>
      </div>
    </div>
  );
}

export function UnlockFields({
  activeMethod,
  passkey,
  pin,
  typed,
  reveal,
  onReveal,
}: {
  /** The method whose controls are drawn. */
  activeMethod: UnlockTabId;
  passkey: {
    readonly shown: boolean;
    /** A first-run seal: which kind of authenticator holds the new key. */
    readonly seals: boolean;
    readonly host: WebauthnHostCheck;
    readonly attachment: PasskeyAttachment;
    readonly onPick: (kind: PasskeyAttachment) => void;
  };
  pin: PinFieldState;
  /** The typed keys: a protector's secret, or a returning vault's password. */
  typed: {
    readonly shown: boolean;
    readonly firstRun: boolean;
    readonly protector: string;
    readonly password: string;
    readonly disabled: boolean;
    readonly bindProtector: (element: HTMLInputElement | null) => void;
    readonly bindPassword: (element: HTMLInputElement | null) => void;
    readonly onProtector: (value: string) => void;
    readonly onPassword: (value: string) => void;
  };
  reveal: boolean;
  onReveal: () => void;
}): ReactElement {
  const protector = activeMethod === "recovery" || activeMethod === "age";
  return (
    <>
      {passkey.shown ? (
        <PasskeyChoice
          host={passkey.host}
          seals={passkey.seals}
          value={passkey.attachment}
          onPick={passkey.onPick}
        />
      ) : null}
      <PinField pin={pin} reveal={reveal} />
      {typed.shown && protector ? (
        <ProtectorField
          method={activeMethod}
          value={typed.protector}
          reveal={reveal}
          disabled={typed.disabled}
          inputRef={typed.bindProtector}
          onValue={typed.onProtector}
          onReveal={onReveal}
        />
      ) : null}
      {typed.shown && !typed.firstRun && activeMethod === "password" ? (
        <PasswordField
          password={typed.password}
          disabled={typed.disabled}
          reveal={reveal}
          onReveal={onReveal}
          bind={typed.bindPassword}
          onPassword={typed.onPassword}
        />
      ) : null}
      {pin.sealing ? (
        <PinConfirmation
          value={pin.confirm}
          onChange={pin.onConfirm}
          inputRef={pin.confirmRef}
          reveal={reveal}
          disabled={pin.busy}
          mismatch={pin.confirm.length > 0 && pin.value !== pin.confirm}
          ready={pin.policyMet && pin.value === pin.confirm}
        />
      ) : null}
    </>
  );
}
