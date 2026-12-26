import type {
  PasskeyProbe,
  PasskeyProbeOptions,
} from "@opensesame/app-core/lib/vault/passkey-unlock-session.js";
import { acceptPasswordSealRefusal } from "@opensesame/app-core/lib/vault/password-seal-notice.js";
import { PasswordSealRefused } from "@opensesame/app-core/lib/vault/password-seal-refusal.js";
import type {
  BegunPasskeyCreate,
  PasskeyAttachment,
  PasskeyCreateOptions,
} from "@opensesame/app-core/lib/vault/protection/adapters/webauthn-prf-ceremony.js";
import type { UnlockTabId } from "@opensesame/app-core/lib/vault/protection/unlock-protector-methods.js";
import { isProtectorUnlockMethod } from "@opensesame/app-core/lib/vault/protection/unlock-protector-methods.js";
import type { ProtectorUnlockInput } from "@opensesame/app-core/lib/vault/protection/unlock-protector-open.js";
import type { SecondStepId } from "@opensesame/app-core/lib/vault/unlock-methods.js";
import type { FormEvent, MutableRefObject } from "react";
import { withUnlockCeremony } from "../../lib/unlock-ceremony-arm.js";
import { makeVault } from "../setup/apply-configuration.js";
import {
  stepPastUnsupported,
  submitFirstRunUnlock,
  submitGuestUnlock,
  submitPasskeyDuressCode,
  submitPrimaryMethodUnlock,
  submitSecondStepUnlock,
} from "./unlock-form-paths.js";
import { applyUnlockSubmitFailure } from "./unlock-submit-errors.js";
import type { PendingFocus } from "./use-refocus-after-failure.js";

type UnlockStore = Readonly<{
  destroy: () => Promise<void>;
  createWithPasskey: (
    signal?: AbortSignal,
    options?: PasskeyCreateOptions,
    begun?: BegunPasskeyCreate,
  ) => Promise<void>;
  recreateWithPasskey: (
    signal?: AbortSignal,
    options?: PasskeyCreateOptions,
    begun?: BegunPasskeyCreate,
  ) => Promise<void>;
  createWithPin: (pin: string) => Promise<void>;
  createGuest: (options?: { resume?: boolean }) => Promise<void>;
  cancelTotpChallenge: () => void;
  redeemRecoveryCode: (code: string) => Promise<void>;
  confirmTotp: (code: string) => Promise<void>;
  confirmRemoteCode: (code: string) => Promise<void>;
  unlockWithPasskey: (signal?: AbortSignal) => Promise<void>;
  probePasskeyCeremony: (
    options?: PasskeyProbeOptions,
  ) => Promise<PasskeyProbe>;
  unlockWithHeldPrf: (prfOutput: ArrayBuffer) => Promise<void>;
  unlockWithPin: (pin: string) => Promise<void>;
  unlock: (password: string) => Promise<void>;
  unlockWithProtector: (input: ProtectorUnlockInput) => Promise<void>;
  probeProtector: (input: ProtectorUnlockInput) => Promise<ArrayBuffer>;
  unlockWithHeldProtectorRoot: (
    root: ArrayBuffer,
    input: Pick<ProtectorUnlockInput, "method">,
  ) => Promise<void>;
  /** The real store's snapshot; mocks omit it. */
  getSnapshot?: () => { header?: unknown };
}>;

/** A failed recreate can already have destroyed the vault: no header, nothing to reseal. */
function vaultDestroyedAfterRecreate(input: {
  store: UnlockStore;
  legacyPasswordRecreate: boolean;
}): boolean {
  if (!input.legacyPasswordRecreate) return false;
  const snapshot = input.store.getSnapshot?.();
  if (!snapshot) return false;
  return snapshot.header == null;
}

export async function submitUnlockForm(input: {
  event: FormEvent;
  busy: boolean;
  setBusy: (busy: boolean) => void;
  setError: (message: string | null) => void;
  firstRun: boolean;
  /** Password-only header on a returning vault: destroy and seal with passkey. */
  legacyPasswordRecreate: boolean;
  /** The guest tomb with no enrolled key: guest entry itself opens it. */
  guestKeyless: boolean;
  awaitingSecondStep: boolean;
  awaitingPasskeyDuressCode: boolean;
  setAwaitingPasskeyDuressCode: (value: boolean) => void;
  recoveryMode: boolean;
  activeMethod: UnlockTabId;
  activeSecondStep: SecondStepId | null;
  store: UnlockStore;
  passkeyAbort: MutableRefObject<AbortController | null>;
  /** The kind of authenticator a first-run passkey seal asks for. */
  attachment: PasskeyAttachment;
  onSealUnsupported: (kind: PasskeyAttachment) => void;
  pin: string;
  confirm: string;
  protectorSecret: string;
  recovery: string;
  totp: string;
  setPin: (value: string) => void;
  setConfirm: (value: string) => void;
  setProtectorSecret: (value: string) => void;
  setRecovery: (value: string) => void;
  setTotp: (value: string) => void;
  pinRef: MutableRefObject<HTMLInputElement | null>;
  protectorRef: MutableRefObject<HTMLInputElement | null>;
  totpRef: MutableRefObject<HTMLInputElement | null>;
  goRef: MutableRefObject<HTMLButtonElement | null>;
  pendingFocus: PendingFocus;
}): Promise<void> {
  input.event.preventDefault();
  if (input.busy) return;
  input.setError(null);
  input.setBusy(true);
  try {
    // A recovery key or other protector the header enrolled opens the vault:
    // it is a road, not a seal, and is allowed before the passkey-only rule.
    if (
      (input.firstRun || input.legacyPasswordRecreate) &&
      input.activeMethod !== "passkey" &&
      !isProtectorUnlockMethod(input.activeMethod)
    ) {
      throw new Error("Choose a passkey for this vault.");
    }
    // The seal runs only on the passkey that confirmed the recreate; a
    // protector method takes the ordinary open road below.
    if (
      input.firstRun ||
      (input.legacyPasswordRecreate && input.activeMethod === "passkey")
    ) {
      await makeVault(
        () =>
          submitFirstRunUnlock({
            ...input,
            legacyPasswordRecreate: input.legacyPasswordRecreate,
          }),
        input.activeMethod === "passkey",
      );
    } else if (input.awaitingPasskeyDuressCode) {
      const outcome = await submitPasskeyDuressCode(input);
      if (outcome === "duress_stop") return;
      input.setAwaitingPasskeyDuressCode(false);
    } else if (input.awaitingSecondStep) {
      // A guest tomb that enrolled a gate takes the same two steps any other
      // vault does — the key first, then the code.
      const outcome = await submitSecondStepUnlock(input);
      if (outcome === "duress_stop") return;
    } else if (input.guestKeyless) {
      await withUnlockCeremony(submitGuestUnlock);
    } else {
      const outcome = await submitPrimaryMethodUnlock(input);
      if (outcome === "duress_stop") return;
      if (outcome === "needs_duress_code") {
        input.setAwaitingPasskeyDuressCode(true);
        return;
      }
    }
    input.setConfirm("");
  } catch (caught) {
    if (
      stepPastUnsupported(
        { ...input, vaultDestroyed: vaultDestroyedAfterRecreate(input) },
        caught,
      )
    )
      return;
    if (caught instanceof PasswordSealRefused) {
      acceptPasswordSealRefusal(caught);
      input.setError(caught.detail);
      return;
    }
    applyUnlockSubmitFailure({
      caught,
      awaitingSecondStep: input.awaitingSecondStep,
      activeMethod: input.activeMethod,
      setError: input.setError,
      setProtectorSecret: input.setProtectorSecret,
      setPin: input.setPin,
      setTotp: input.setTotp,
      totpRef: input.totpRef,
      pinRef: input.pinRef,
      protectorRef: input.protectorRef,
      goRef: input.goRef,
      pendingFocus: input.pendingFocus,
    });
  } finally {
    input.setBusy(false);
  }
}
