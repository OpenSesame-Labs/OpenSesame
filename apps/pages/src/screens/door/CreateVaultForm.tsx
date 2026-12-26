/**
 * The one form between a new person and their vault: a passkey and one
 * worded button.
 *
 * The button is never greyed out. A ceremony that fails says so in the
 * notifications tray only — nothing is written on the form. A password wrap
 * is a tray notice only. Aborting to switch authenticator kind stays quiet.
 * Another tab's vault still offers Go to my vault.
 */

import { holdDirtyEdit } from "@opensesame/app-core/lib/dirty-edit.js";
import {
  dismissNotice,
  setStatusNotice,
} from "@opensesame/app-core/lib/notices.js";
import { acceptPasswordSealRefusal } from "@opensesame/app-core/lib/vault/password-seal-notice.js";
import {
  type BegunPasskeyCreate,
  type PasskeyAttachment,
  type PasskeyCreateOptions,
  beginPasskeyCreateCeremony,
} from "@opensesame/app-core/lib/vault/protection/adapters/webauthn-prf-ceremony.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import { checkWebauthnHost } from "@opensesame/app-core/lib/vault/unlock-methods.js";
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
  VAULT_ELSEWHERE,
  makeVault,
} from "../setup/apply-configuration.js";
import {
  DurabilityNote,
  GoToMyVault,
  UsualFeaturesNote,
} from "../unlock/Notes.js";
import { PasskeyChoice } from "../unlock/PasskeyChoice.js";
import { usePasskeyRoad } from "../unlock/use-passkey-road.js";
import { useRefocusAfterFailure } from "../unlock/use-refocus-after-failure.js";
import "../door.css";

export const createVaultDependencies = {
  createWithPasskey: (
    signal?: AbortSignal,
    options?: PasskeyCreateOptions,
    begun?: BegunPasskeyCreate,
  ): Promise<void> => vaultStore.createWithPasskey(signal, options, begun),
};

function formProblem(caught: unknown): string {
  if (
    caught instanceof Error &&
    /already exists in this scope/.test(caught.message)
  ) {
    return VAULT_ELSEWHERE;
  }
  const text = caught instanceof Error ? caught.message : "";
  return text || "Your vault could not be created. Try again.";
}

function aborted(caught: unknown): boolean {
  return caught instanceof DOMException && caught.name === "AbortError";
}

/** A ceremony in flight is not lost to an app update that reloads the page. */
function useKeepTyped(typed: boolean): void {
  useEffect(() => {
    if (!typed) return;
    return holdDirtyEdit("create-vault");
  }, [typed]);
}

/** What is wrong with the ceremony, and the one press that starts it. */
function useCreateVault(
  buttonRef: RefObject<HTMLButtonElement | null>,
  disabled: boolean,
  onBusy: (busy: boolean) => void,
  attachment: PasskeyAttachment,
) {
  const running = useRef(false);
  const attempt = useRef(0);
  const abort = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  // Enter loses the caret when the form goes quiet; a failure puts it on the
  // button that tries again.
  const pendingFocus = useRefocusAfterFailure(busy, false);
  useKeepTyped(busy);
  useEffect(() => () => abort.current?.abort(), []);

  function reportProblem(next: string): void {
    setStatusNotice({
      id: "create-vault",
      tone: "err",
      title: "Create vault",
      body: next,
    });
    setFailure(next);
    pendingFocus.current = buttonRef;
  }

  async function onSubmit(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (running.current || disabled) return;
    const ticket = ++attempt.current;
    const controller = new AbortController();
    abort.current = controller;
    // WebKit forgets this tap at the first await. Start the prompt now.
    let begun: BegunPasskeyCreate;
    try {
      begun = beginPasskeyCreateCeremony(undefined, controller.signal, {
        attachment,
      });
    } catch (caught) {
      controller.abort();
      if (abort.current === controller) abort.current = null;
      if (aborted(caught)) return;
      reportProblem(formProblem(caught));
      return;
    }
    setFailure(null);
    dismissNotice("create-vault");
    dismissNotice("vault:password-seal-refused");
    running.current = true;
    setBusy(true);
    onBusy(true);
    // The busy effect arms this hold only after the handler yields.
    // The ceremony has already started, so hold now.
    let releaseDirty = (): void => {};
    try {
      // The passkey prompt needs this press, so features wait until the vault exists.
      await makeVault(() => {
        releaseDirty = holdDirtyEdit("create-vault");
        // The kind switch already aborted `controller`. The store must see
        // that and refuse to persist. Once this promise fulfills, the seal
        // is committed: throwing AbortError here would skip the recovery
        // offer and leave an idle door over a vault that exists.
        return createVaultDependencies.createWithPasskey(
          controller.signal,
          { attachment },
          begun,
        );
      }, true);
    } catch (caught) {
      const stillOurs = abort.current === controller;
      if (acceptPasswordSealRefusal(caught)) {
        controller.abort();
        dismissNotice("create-vault");
        if (stillOurs) attempt.current = ticket;
        return;
      }
      if (aborted(caught)) {
        // A kind switch bumps `attempt` without starting a submit. This
        // settlement still owns the form unless a newer submit replaced it.
        if (stillOurs) attempt.current = ticket;
        return;
      }
      if (!stillOurs) return;
      controller.abort();
      attempt.current = ticket;
      reportProblem(formProblem(caught));
    } finally {
      // A kind switch bumps the ticket and does not start a submit, so this
      // controller still owns the busy flag and the reload hold. Only a
      // newer submit, which replaces the controller, may keep them.
      if (abort.current === controller || ticket === attempt.current) {
        releaseDirty();
        if (abort.current === controller) abort.current = null;
        running.current = false;
        setBusy(false);
        onBusy(false);
      }
    }
  }

  function cancelCeremony(): void {
    attempt.current += 1;
    abort.current?.abort();
  }

  return { busy, failure, onSubmit, cancelCeremony };
}

export function CreateVaultForm({
  createRef,
  disabled,
  onBusy,
}: {
  /** The screen lands the keyboard here. */
  createRef: RefObject<HTMLButtonElement | null>;
  /** Another road is under way. */
  disabled: boolean;
  onBusy: (busy: boolean) => void;
}) {
  const platformTarget = useGuideTarget<HTMLButtonElement>(
    "unlock.create-password",
  );
  const keyTarget = useGuideTarget<HTMLButtonElement>("unlock.create-confirm");
  const createTarget = useGuideTarget<HTMLButtonElement>("unlock.create");
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const { durable } = useVault();
  const host = checkWebauthnHost();
  const passkeyOk = usePasskeyRoad(host.ok);
  const [attachment, setAttachment] = useState<PasskeyAttachment>("platform");
  const form = useCreateVault(buttonRef, disabled, onBusy, attachment);
  const pickAttachment = (kind: PasskeyAttachment) => {
    if (kind === attachment) return;
    form.cancelCeremony();
    setAttachment(kind);
  };
  return (
    <form
      className="door__form"
      aria-labelledby="door-title"
      noValidate
      onSubmit={(event) => void form.onSubmit(event)}
    >
      <DurabilityNote durable={durable} />
      {passkeyOk ? (
        <PasskeyChoice
          host={host}
          seals
          value={attachment}
          onPick={pickAttachment}
          kindRef={(kind, element) => {
            if (kind === "platform") platformTarget(element);
            else keyTarget(element);
          }}
        />
      ) : (
        <PasskeyChoice host={host} seals={false} value={attachment} onPick={() => {}} />
      )}
      <p className="door__note">
        We can’t reset this for you. Next, you can save a recovery key.
      </p>
      <button
        ref={(element) => {
          buttonRef.current = element;
          createRef.current = element;
          createTarget(element);
        }}
        type="submit"
        className="plain-key"
        disabled={disabled || form.busy}
        aria-busy={form.busy}
      >
        {form.busy ? "Creating your vault…" : "Create my vault"}
      </button>
      <UsualFeaturesNote />
      <GoToMyVault said={form.failure} />
      <FailureNotice
        id="create-vault"
        title="Create vault"
        message={form.failure}
      />
    </form>
  );
}
