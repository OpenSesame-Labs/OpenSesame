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
import { makeVault } from "../setup/apply-configuration.js";
import {
  DurabilityNote,
  GoToMyVault,
  UsualFeaturesNote,
} from "../unlock/Notes.js";

export const createVaultDependencies = {
  createWithPasskey: (signal: AbortSignal) =>
    vaultStore.createWithPasskey(signal),
};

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
  const [failure, setFailure] = useState<string | null>(null);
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
      setFailure(
        error instanceof Error && error.message
          ? error.message
          : "Could not create a passkey. Try a device or security key that supports PRF.",
      );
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
      <p className="door__note">
        Use your device or a security key that supports passkeys with PRF. Next,
        you can save a recovery key.
      </p>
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
      <UsualFeaturesNote />
      <p className="hint door__problem" aria-live="polite">
        {failure}
      </p>
      <GoToMyVault said={failure} />
      <FailureNotice
        id="front-door:create"
        title="Create vault"
        message={failure}
      />
    </form>
  );
}
