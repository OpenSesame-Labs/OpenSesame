import type {
  PasskeyProbe,
  PasskeyProbeOptions,
} from "@opensesame/app-core/lib/vault/passkey-unlock-session.js";
import type { UnlockTabId } from "@opensesame/app-core/lib/vault/protection/unlock-protector-methods.js";
import type { ProtectorUnlockInput } from "@opensesame/app-core/lib/vault/protection/unlock-protector-open.js";
import {
  type PasskeyAttachment,
  type PasskeyCreateHandshake,
  type PasskeyCreateOptions,
  type SecondStepId,
  startPasskeyCreateHandshake,
} from "@opensesame/app-core/lib/vault/unlock-methods.js";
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
  createWithPasskey: (
    signal?: AbortSignal,
    options?: PasskeyCreateOptions,
    createHandshake?: PasskeyCreateHandshake,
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
}>;

export async function submitUnlockForm(input: {
  event: FormEvent;
  busy: boolean;
  submitting: MutableRefObject<boolean>;
  setBusy: (busy: boolean) => void;
  setError: (message: string | null) => void;
  firstRun: boolean;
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
  /** False when this browser cannot create a passkey. Submit must not start one. */
  passkeyOk: boolean;
  onSealUnsupported: (kind: PasskeyAttachment) => void;
  pin: string;
  confirm: string;
  password: string;
  protectorSecret: string;
  recovery: string;
  totp: string;
  setPin: (value: string) => void;
  setConfirm: (value: string) => void;
  setPassword: (value: string) => void;
  setProtectorSecret: (value: string) => void;
  setRecovery: (value: string) => void;
  setTotp: (value: string) => void;
  pinRef: MutableRefObject<HTMLInputElement | null>;
  passwordRef: MutableRefObject<HTMLInputElement | null>;
  protectorRef: MutableRefObject<HTMLInputElement | null>;
  totpRef: MutableRefObject<HTMLInputElement | null>;
  pendingFocus: PendingFocus;
}): Promise<void> {
  input.event.preventDefault();
  if (input.submitting.current || input.busy) return;
  input.submitting.current = true;
  let passkeyHandshake: PasskeyCreateHandshake | undefined;
  try {
    input.setError(null);
    input.setBusy(true);
    try {
      if (input.firstRun) {
        const passkeySeal =
          input.activeMethod === "passkey" && input.passkeyOk;
        if (input.activeMethod === "passkey" && !input.passkeyOk) {
          throw new Error("This browser cannot create a passkey vault.");
        }
        if (passkeySeal) {
          // Click turn, before makeVault awaits. A passkey seal defers its
          // feature setup until after the ceremony, so credentials.create
          // stays inside the tap. submitFirstRunUnlock keeps this controller.
          input.passkeyAbort.current?.abort();
          const controller = new AbortController();
          input.passkeyAbort.current = controller;
          passkeyHandshake = startPasskeyCreateHandshake(
            { attachment: input.attachment },
            controller.signal,
          );
        }
        await makeVault(
          () =>
            submitFirstRunUnlock(
              passkeyHandshake ? { ...input, passkeyHandshake } : input,
            ),
          passkeySeal,
        );
        // The ceremony promise can still reject after create resolves.
        // Catch it here, and drop the controller so the next submit does
        // not abort a finished seal.
        if (passkeyHandshake) void passkeyHandshake.credential.catch(() => {});
        input.passkeyAbort.current = null;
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
      // A first-run passkey failure before or during makeVault still has the
      // ceremony promise in flight. Sink it before aborting the controller
      // that started credentials.create, or the rejection is unhandled.
      if (input.firstRun && input.activeMethod === "passkey") {
        if (passkeyHandshake) void passkeyHandshake.credential.catch(() => {});
        input.passkeyAbort.current?.abort();
        input.passkeyAbort.current = null;
      }
      if (stepPastUnsupported(input, caught)) return;
      applyUnlockSubmitFailure({
        caught,
        awaitingSecondStep: input.awaitingSecondStep,
        activeMethod: input.activeMethod,
        setError: input.setError,
        setPassword: input.setPassword,
        setProtectorSecret: input.setProtectorSecret,
        setPin: input.setPin,
        setTotp: input.setTotp,
        totpRef: input.totpRef,
        pinRef: input.pinRef,
        passwordRef: input.passwordRef,
        protectorRef: input.protectorRef,
        pendingFocus: input.pendingFocus,
      });
    } finally {
      input.setBusy(false);
    }
  } finally {
    input.submitting.current = false;
  }
}
