import {
  PrfCeremonyError,
  isPrfUnsupported,
} from "@opensesame/app-core/lib/vault/protection/adapters/webauthn-prf-output.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import {
  type FormEvent,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from "react";
import { FailureNotice } from "../../components/FailureNotice.js";
import { useVault } from "../../lib/vault/hooks.js";
import { useGuideTarget } from "../../tutorial/registry/react.jsx";
import {
  VaultElsewhereError,
  makeVault,
} from "../setup/apply-configuration.js";
import { DurabilityNote, GoToMyVault } from "../unlock/Notes.js";

export const createVaultDependencies = {
  createWithPasskey: (signal: AbortSignal) =>
    vaultStore.createWithPasskey(signal),
};

function creationMessage(error: Error | null): string {
  if (error instanceof PrfCeremonyError) {
    return error.code === "canceled"
      ? "Passkey setup was canceled. Try again."
      : "Couldn’t create a passkey. Try another device or security key.";
  }
  if (error instanceof VaultElsewhereError) return error.message;
  if (
    error &&
    (error.name === "QuotaExceededError" || error.message === "Storage is full")
  )
    return "Storage is full. Free up space and try again.";
  return "Couldn’t create your vault. Try again.";
}

function creationFailure(error: Error | null) {
  if (isPrfUnsupported(error)) {
    return {
      notice: "This passkey can’t protect your vault.",
      action:
        "Try a device or security key. If Bitwarden opens, choose “Use your device or hardware key”, then “Always for this site”.",
    };
  }
  const message = creationMessage(error);
  return { notice: message, action: message };
}

export function CreateVaultForm({
  buttonRef,
  disabled,
  onBusy,
}: {
  buttonRef: RefObject<HTMLButtonElement | null>;
  disabled: boolean;
  onBusy: (busy: boolean) => void;
}) {
  const createTarget = useGuideTarget<HTMLButtonElement>("unlock.create");
  const { durable } = useVault();
  const pending = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<ReturnType<
    typeof creationFailure
  > | null>(null);
  useEffect(() => () => pending.current?.abort(), []);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (pending.current || disabled) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    onBusy(true);
    setFailure(null);
    try {
      // Start WebAuthn within the user gesture, before applying defaults.
      await makeVault(
        () => createVaultDependencies.createWithPasskey(controller.signal),
        true,
      );
    } catch (error) {
      if (controller.signal.aborted) return;
      setFailure(creationFailure(error instanceof Error ? error : null));
      buttonRef.current?.focus();
    } finally {
      pending.current = null;
      setBusy(false);
      onBusy(false);
    }
  }

  return (
    <form
      className="door__form"
      aria-labelledby="door-title"
      onSubmit={onSubmit}
    >
      <DurabilityNote durable={durable} />
      <button
        ref={(element) => {
          buttonRef.current = element;
          createTarget(element);
        }}
        type="submit"
        className="plain-key"
        disabled={disabled}
        aria-disabled={busy ? true : undefined}
        aria-busy={busy}
      >
        {busy ? "Creating your vault…" : "Create my vault"}
      </button>
      <p className="hint door__problem" aria-live="polite">
        {failure?.action}
      </p>
      <GoToMyVault said={failure?.notice} />
      <FailureNotice
        id="front-door:create"
        title="Create vault"
        message={failure?.notice}
      />
    </form>
  );
}
