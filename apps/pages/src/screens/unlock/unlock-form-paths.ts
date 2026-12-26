import { resumeGuestSession } from "@opensesame/app-core/lib/guest-auth.js";
import type {
  PasskeyProbe,
  PasskeyProbeOptions,
} from "@opensesame/app-core/lib/vault/passkey-unlock-session.js";
import {
  type BegunPasskeyCreate,
  type PasskeyAttachment,
  type PasskeyCreateOptions,
  beginPasskeyCreateCeremony,
} from "@opensesame/app-core/lib/vault/protection/adapters/webauthn-prf-ceremony.js";
import { isPrfUnsupported } from "@opensesame/app-core/lib/vault/protection/adapters/webauthn-prf-output.js";
import {
  type UnlockTabId,
  isProtectorUnlockMethod,
} from "@opensesame/app-core/lib/vault/protection/unlock-protector-methods.js";
import type { ProtectorUnlockInput } from "@opensesame/app-core/lib/vault/protection/unlock-protector-open.js";
import type { SecondStepId } from "@opensesame/app-core/lib/vault/unlock-methods.js";
import {
  completePasskeyDuressCode,
  unlockWithPasskeyAfterDuressGate,
} from "@opensesame/app-core/screens/unlock/unlock-passkey-duress.js";
import { unlockWithProtectorAfterDuressGate } from "@opensesame/app-core/screens/unlock/unlock-protector-duress.js";
import { unlockSecondStepAfterDuressGate } from "@opensesame/app-core/screens/unlock/unlock-second-step-duress.js";
import type { MutableRefObject } from "react";
import {
  cancelUnlockCeremony,
  withUnlockCeremony,
} from "../../lib/unlock-ceremony-arm.js";

type UnlockStore = Readonly<{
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

export async function submitFirstRunUnlock(input: {
  activeMethod: UnlockTabId;
  store: UnlockStore;
  passkeyAbort: MutableRefObject<AbortController | null>;
  attachment?: PasskeyCreateOptions["attachment"];
  pin: string;
  confirm: string;
  setPin: (value: string) => void;
  legacyPasswordRecreate?: boolean;
}): Promise<void> {
  // A password or PIN never seals a vault header. Refuse before any store
  // call so a PIN tab, a keyboard path, or a tutorial step cannot reach
  // `createWithPin`.
  if (input.activeMethod !== "passkey") {
    throw new Error("Choose a passkey for this vault.");
  }
  const controller = new AbortController();
  input.passkeyAbort.current = controller;
  try {
    // Same turn as the tap. An await before this is a cancelled create on
    // iPhone Safari.
    const begun = beginPasskeyCreateCeremony(undefined, controller.signal, {
      attachment: input.attachment,
    });
    const seal = input.legacyPasswordRecreate
      ? input.store.recreateWithPasskey.bind(input.store)
      : input.store.createWithPasskey.bind(input.store);
    await seal(controller.signal, { attachment: input.attachment }, begun);
  } catch (caught) {
    // A failed or cancelled seal can leave the create prompt in flight
    // (a recreate may already have destroyed the vault). Drop the prompt
    // so a retry starts clean.
    controller.abort();
    throw caught;
  } finally {
    if (input.passkeyAbort.current === controller)
      input.passkeyAbort.current = null;
  }
}

/**
 * A passkey that cannot answer PRF steps to the other authenticator kind.
 * That covers a first-run seal and a legacy recreate. A security key that
 * cannot seal steps back to this device, not to a PIN: the vault header
 * has no PIN fallback.
 */
export function stepPastUnsupported<Thrown>(
  input: {
    firstRun: boolean;
    /** Replacing a password or PIN wrap with a passkey is a seal, too. */
    legacyPasswordRecreate?: boolean;
    activeMethod: UnlockTabId;
    attachment: PasskeyAttachment;
    onSealUnsupported: (kind: PasskeyAttachment) => void;
    /**
     * The recreate already destroyed the vault: a PRF failure now is not a
     * "try the other kind" — there is no vault left to reseal, so the error
     * is reported instead of stepping past it.
     */
    vaultDestroyed?: boolean;
  },
  caught: Thrown,
): boolean {
  const sealing = input.firstRun || input.legacyPasswordRecreate === true;
  if (!sealing || input.activeMethod !== "passkey") return false;
  if (input.vaultDestroyed === true) return false;
  if (!isPrfUnsupported(caught)) return false;
  input.onSealUnsupported(input.attachment);
  return true;
}

export async function submitSecondStepUnlock(input: {
  recoveryMode: boolean;
  activeSecondStep: SecondStepId | null;
  store: UnlockStore;
  recovery: string;
  totp: string;
  setRecovery: (value: string) => void;
  setTotp: (value: string) => void;
}): Promise<"duress_stop" | "done"> {
  const outcome = await withUnlockCeremony(() =>
    unlockSecondStepAfterDuressGate({
      store: input.store,
      recoveryMode: input.recoveryMode,
      activeSecondStep: input.activeSecondStep,
      recovery: input.recovery,
      totp: input.totp,
    }),
  );
  if (input.recoveryMode) input.setRecovery("");
  else input.setTotp("");
  if (outcome === "duress_session") {
    cancelUnlockCeremony();
    return "duress_stop";
  }
  return "done";
}

type ProtectorSubmit = {
  method: ProtectorUnlockInput["method"];
  store: UnlockStore;
  passkeyAbort: MutableRefObject<AbortController | null>;
  protectorSecret: string;
  setProtectorSecret: (value: string) => void;
};

/** A recovery key, age identity or age passkey enrolled in the manifest. */
async function submitProtectorUnlock(
  input: ProtectorSubmit,
): Promise<"duress_stop" | "needs_duress_code" | "done"> {
  const controller = new AbortController();
  input.passkeyAbort.current = controller;
  try {
    const outcome = await withUnlockCeremony(() =>
      unlockWithProtectorAfterDuressGate(input.store, {
        method: input.method,
        secret: input.protectorSecret,
        signal: controller.signal,
      }),
    );
    if (outcome === "needs_duress_code") {
      cancelUnlockCeremony();
      return "needs_duress_code";
    }
    if (outcome === "duress_session") {
      cancelUnlockCeremony();
      return "duress_stop";
    }
    return "done";
  } finally {
    input.setProtectorSecret("");
    if (input.passkeyAbort.current === controller)
      input.passkeyAbort.current = null;
  }
}

export async function submitPrimaryMethodUnlock(input: {
  activeMethod: UnlockTabId;
  store: UnlockStore;
  passkeyAbort: MutableRefObject<AbortController | null>;
  pin: string;
  protectorSecret: string;
  setPin: (value: string) => void;
  setConfirm: (value: string) => void;
  setProtectorSecret: (value: string) => void;
}): Promise<"duress_stop" | "needs_duress_code" | "done"> {
  if (isProtectorUnlockMethod(input.activeMethod)) {
    return submitProtectorUnlock({ ...input, method: input.activeMethod });
  }
  if (input.activeMethod === "passkey") {
    const controller = new AbortController();
    input.passkeyAbort.current = controller;
    try {
      const outcome = await withUnlockCeremony(() =>
        unlockWithPasskeyAfterDuressGate(input.store, controller.signal),
      );
      if (outcome === "needs_duress_code") {
        cancelUnlockCeremony();
        return "needs_duress_code";
      }
      if (outcome === "duress_session") {
        cancelUnlockCeremony();
        return "duress_stop";
      }
      return "done";
    } finally {
      if (input.passkeyAbort.current === controller)
        input.passkeyAbort.current = null;
    }
  }
  // A password or PIN wrap does not open the header. Duress codes use
  // `submitPasskeyDuressCode`, not this road.
  throw new Error("Choose a passkey for this vault.");
}

export async function submitPasskeyDuressCode(input: {
  store: UnlockStore;
  pin: string;
  setPin: (value: string) => void;
}): Promise<"duress_stop" | "done"> {
  const outcome = await withUnlockCeremony(() =>
    completePasskeyDuressCode(input.store, input.pin),
  );
  input.setPin("");
  if (outcome === "duress_session") {
    cancelUnlockCeremony();
    return "duress_stop";
  }
  return "done";
}

export async function submitGuestUnlock(): Promise<void> {
  await resumeGuestSession();
}
