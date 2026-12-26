import { resumeGuestSession } from "@opensesame/app-core/lib/guest-auth.js";
import type {
  PasskeyProbe,
  PasskeyProbeOptions,
} from "@opensesame/app-core/lib/vault/passkey-unlock-session.js";
import { isPrfUnsupported } from "@opensesame/app-core/lib/vault/protection/adapters/webauthn-prf-output.js";
import {
  type UnlockTabId,
  isProtectorUnlockMethod,
} from "@opensesame/app-core/lib/vault/protection/unlock-protector-methods.js";
import type { ProtectorUnlockInput } from "@opensesame/app-core/lib/vault/protection/unlock-protector-open.js";
import type { SecondStepId } from "@opensesame/app-core/lib/vault/unlock-methods.js";
import {
  type PasskeyAttachment,
  type PasskeyCreateHandshake,
  type PasskeyCreateOptions,
  startPasskeyCreateHandshake,
} from "@opensesame/app-core/lib/vault/unlock-methods.js";
import {
  completePasskeyDuressCode,
  unlockWithPasskeyAfterDuressGate,
} from "@opensesame/app-core/screens/unlock/unlock-passkey-duress.js";
import { unlockWithPasswordAfterDuressGate } from "@opensesame/app-core/screens/unlock/unlock-password-duress.js";
import { unlockWithPinAfterDuressGate } from "@opensesame/app-core/screens/unlock/unlock-pin-duress.js";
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

export async function submitFirstRunUnlock(input: {
  activeMethod: UnlockTabId;
  store: UnlockStore;
  passkeyAbort: MutableRefObject<AbortController | null>;
  attachment?: PasskeyCreateOptions["attachment"];
  passkeyHandshake?: PasskeyCreateHandshake;
  pin: string;
  confirm: string;
  setPin: (value: string) => void;
}): Promise<void> {
  if (input.activeMethod !== "passkey") {
    throw new Error("Seal this vault with a passkey.");
  }
  // A handshake started in this click already owns passkeyAbort. Aborting
  // that controller cancels credentials.create before createWithPasskey can
  // finish it. Pass that same signal through; abort only after create fails.
  const handed = input.passkeyHandshake;
  let controller = handed ? input.passkeyAbort.current : null;
  if (!controller) {
    input.passkeyAbort.current?.abort();
    controller = new AbortController();
    input.passkeyAbort.current = controller;
  }
  let handshake = handed;
  try {
    if (!handshake) {
      // Still inside the tap: credentials.create runs before the first await.
      // A throw after create() has started must still abort this controller,
      // or the ceremony keeps running with nobody holding the handshake.
      try {
        handshake = startPasskeyCreateHandshake(
          { attachment: input.attachment },
          controller.signal,
        );
      } catch (error) {
        controller.abort();
        throw error;
      }
    }
    await input.store.createWithPasskey(
      controller.signal,
      { attachment: input.attachment },
      handshake,
    );
  } catch (caught) {
    if (handshake) void handshake.credential.catch(() => {});
    controller.abort();
    throw caught;
  } finally {
    if (input.passkeyAbort.current === controller)
      input.passkeyAbort.current = null;
  }
}

/**
 * A passkey seal that an authenticator cannot answer is stepped past, not
 * reported: the form moves to the next road and says so in the tray.
 */
export function stepPastUnsupported<Thrown>(
  input: {
    firstRun: boolean;
    activeMethod: UnlockTabId;
    attachment: PasskeyAttachment;
    onSealUnsupported: (kind: PasskeyAttachment) => void;
  },
  caught: Thrown,
): boolean {
  if (!input.firstRun || input.activeMethod !== "passkey") return false;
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
  password: string;
  protectorSecret: string;
  setPin: (value: string) => void;
  setConfirm: (value: string) => void;
  setPassword: (value: string) => void;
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
  if (input.activeMethod === "pin") {
    const pinOutcome = await withUnlockCeremony(() =>
      unlockWithPinAfterDuressGate(input.store, input.pin),
    );
    input.setPin("");
    input.setConfirm("");
    if (pinOutcome === "duress_session") {
      cancelUnlockCeremony();
      return "duress_stop";
    }
    return "done";
  }
  const passwordOutcome = await withUnlockCeremony(() =>
    unlockWithPasswordAfterDuressGate(input.store, input.password),
  );
  input.setPassword("");
  if (passwordOutcome === "duress_session") {
    cancelUnlockCeremony();
    return "duress_stop";
  }
  return "done";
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
