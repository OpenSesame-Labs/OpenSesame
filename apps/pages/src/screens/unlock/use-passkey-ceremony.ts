import {
  dismissNotice,
  setStatusNotice,
} from "@opensesame/app-core/lib/notices.js";
import type { PasskeyAttachment } from "@opensesame/app-core/lib/vault/protection/adapters/webauthn-prf-ceremony.js";
import type { UnlockTabId } from "@opensesame/app-core/lib/vault/protection/unlock-protector-methods.js";
import { cancelPasskeyDuressCode } from "@opensesame/app-core/screens/unlock/unlock-passkey-duress.js";
import { useCallback, useEffect, useRef, useState } from "react";

/**
 * The pending platform prompt and what a ceremony held for its complete code —
 * the root an age passkey opened, the PRF output and the duress evidence.
 *
 * Switching methods (or leaving the passkey tab) must cancel any pending
 * prompt: a blocking WebAuthn request must never hold the other unlock modes
 * hostage. And leaving the screen by any road — all vaults, setup, sign-in, a
 * vault switch, an unlock — must drop what was held, not only a tab click: a
 * root left in memory after the person walked away is spendable by whatever
 * code runs next.
 */
export function usePasskeyCeremony(
  setAwaitingCode: (value: boolean) => void,
  setBusy: (value: boolean) => void,
  setError: (message: string | null) => void,
  _setMethod: (id: UnlockTabId) => void,
) {
  const passkeyAbort = useRef<AbortController | null>(null);
  // Where a first-run passkey is made. Choosing the other kind is how a person
  // leaves a prompt that will never answer, so it cancels the pending one.
  const [attachment, setAttachment] = useState<PasskeyAttachment>("platform");
  // Classes that already failed PRF. A second miss must not flip back to one.
  const failedAttachment = useRef<Set<PasskeyAttachment>>(new Set());
  // Why the form moved to another kind of key by itself, said on the form.
  const [aside, setAside] = useState<string | null>(null);
  const cancelPasskeyCeremony = useCallback(() => {
    setAside(null);
    if (passkeyAbort.current) {
      passkeyAbort.current.abort();
      passkeyAbort.current = null;
    }
    cancelPasskeyDuressCode();
    setAwaitingCode(false);
    setBusy(false);
  }, [setAwaitingCode, setBusy]);
  useEffect(
    () => () => {
      passkeyAbort.current?.abort();
      passkeyAbort.current = null;
      cancelPasskeyDuressCode();
      dismissNotice("unlock:authenticator");
    },
    [],
  );
  const pickAttachment = useCallback(
    (kind: PasskeyAttachment) => {
      cancelPasskeyCeremony();
      dismissNotice("unlock:authenticator");
      setAttachment(kind);
      setError(null);
    },
    [cancelPasskeyCeremony, setError],
  );
  /**
   * An authenticator that cannot answer PRF cannot seal a vault, and no second
   * try on it will. Remember that class. The form moves to the other kind
   * while it has not failed yet. When both kinds have failed, it stops.
   * A vault is created with a passkey only — this does not offer a PIN or a
   * password.
   */
  const sealUnsupported = useCallback((kind: PasskeyAttachment) => {
    const failed = failedAttachment.current;
    failed.add(kind);
    const other: PasskeyAttachment =
      kind === "platform" ? "cross-platform" : "platform";
    const otherFailed = failed.has(other);
    if (!otherFailed) setAttachment(other);
    let why: string;
    if (otherFailed) {
      why =
        "Neither this device’s passkey nor a security key can protect a vault. A vault is created with a passkey only. Try another device, or a different security key.";
    } else if (kind === "platform") {
      why =
        "This device’s passkey cannot protect a vault. Try a security key, or use Create vault with passkey again.";
    } else {
      why =
        "That security key cannot protect a vault. Switch to this device’s passkey and try Create vault with passkey again.";
    }
    setAside(why);
    setStatusNotice({
      id: "unlock:authenticator",
      tone: otherFailed ? "err" : "info",
      title: "Passkey",
      body: why,
    });
  }, []);
  return {
    passkeyAbort,
    cancelPasskeyCeremony,
    attachment,
    pickAttachment,
    sealUnsupported,
    aside,
  };
}
