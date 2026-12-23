/**
 * The one form between a new person and their vault: a password, the same
 * password again, one worded button (ADR 0231).
 *
 * The button is never greyed out. Pressed too early it says, under the field
 * that needs it, what is still missing, and puts the caret there: a control
 * that refuses without a reason is where a first-time tester gave up.
 */

import { holdDirtyEdit } from "@opensesame/app-core/lib/dirty-edit.js";
import {
  MIN_MASTER_PASSWORD_LENGTH,
  masterPasswordProblem,
} from "@opensesame/app-core/lib/vault/prefs.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import {
  type FormEvent,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from "react";
import { FailureNotice } from "../../components/FailureNotice.js";
import { IconEye, IconEyeOff } from "../../components/Icons.js";
import { landFocus } from "../../lib/focus.js";
import { useGuideTarget } from "../../tutorial/registry/react.jsx";
import { makeVault } from "../setup/apply-configuration.js";
import { useRefocusAfterFailure } from "../unlock/use-refocus-after-failure.js";
import "../../components/recovery-key-offer.css";

export const createVaultDependencies = {
  create: (password: string): Promise<void> => vaultStore.create(password),
  reload: (): void => location.reload(),
};

const ELSEWHERE =
  "You already made a vault on this device, perhaps in another tab. Open it with the password you chose there.";
const MISMATCH = "The two passwords are not the same. Type it again.";

type Problem = Readonly<{
  field: "password" | "confirm" | "form";
  text: string;
  /** Another tab made the vault: this page has to start again to open it. */
  elsewhere?: boolean;
}>;

function problemWith(password: string, confirm: string): Problem | null {
  const weak = masterPasswordProblem(password);
  if (weak) return { field: "password", text: weak };
  if (password !== confirm) return { field: "confirm", text: MISMATCH };
  return null;
}

function formProblem<Thrown>(caught: Thrown): Problem {
  const text = caught instanceof Error ? caught.message : "";
  if (/already exists in this scope/.test(text))
    return { field: "form", text: ELSEWHERE, elsewhere: true };
  return {
    field: "form",
    text: text || "Your vault could not be created. Try again.",
  };
}

/** Something typed is not lost to an app update that reloads the page. */
function useKeepTyped(typed: boolean): void {
  useEffect(() => {
    if (!typed) return;
    return holdDirtyEdit("create-vault");
  }, [typed]);
}

function PasswordField({
  id,
  label,
  value,
  problem,
  hint,
  reveal,
  disabled,
  inputRef,
  onChange,
  onReveal,
}: {
  id: string;
  label: string;
  value: string;
  problem: string | null;
  hint?: string;
  reveal: boolean;
  disabled: boolean;
  inputRef: (element: HTMLInputElement | null) => void;
  onChange: (value: string) => void;
  onReveal?: () => void;
}) {
  const said = problem ?? hint;
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <div className="unlock__reveal">
        <input
          id={id}
          ref={inputRef}
          type={reveal ? "text" : "password"}
          autoComplete="new-password"
          autoCapitalize="none"
          spellCheck={false}
          value={value}
          disabled={disabled}
          aria-invalid={problem ? true : undefined}
          aria-describedby={said ? `${id}-hint` : undefined}
          onChange={(event) => onChange(event.target.value)}
        />
        {onReveal ? (
          <button
            type="button"
            className="icon-btn"
            onClick={onReveal}
            aria-label={reveal ? "Hide password" : "Show password"}
            title={reveal ? "Hide password" : "Show password"}
          >
            {reveal ? <IconEyeOff size={18} /> : <IconEye size={18} />}
          </button>
        ) : null}
      </div>
      {said ? (
        <p
          id={`${id}-hint`}
          className={problem ? "hint door__problem" : "hint"}
          aria-live="polite"
        >
          {said}
        </p>
      ) : null}
    </div>
  );
}

type Fields = Readonly<{
  passwordRef: RefObject<HTMLInputElement | null>;
  confirmRef: RefObject<HTMLInputElement | null>;
  buttonRef: RefObject<HTMLButtonElement | null>;
}>;

/** What was typed, what is wrong with it, and the one press that acts on it. */
function useCreateVault(
  { passwordRef, confirmRef, buttonRef }: Fields,
  disabled: boolean,
  onBusy: (busy: boolean) => void,
) {
  const running = useRef(false);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  // Enter in a field loses the caret when the fields go quiet; a failure puts
  // it on the button that tries again.
  const pendingFocus = useRefocusAfterFailure(busy, false);
  useKeepTyped(busy || password !== "" || confirm !== "");

  function show(next: Problem): void {
    setProblem(next);
    const field =
      next.field === "confirm" ? confirmRef.current : passwordRef.current;
    landFocus(field);
    // The button is below both fields on a small phone; the reason is not.
    field?.scrollIntoView?.({ block: "center" });
  }

  async function onSubmit(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (running.current || disabled) return;
    setFailure(null);
    const wrong = problemWith(password, confirm);
    if (wrong) {
      show(wrong);
      return;
    }
    running.current = true;
    setProblem(null);
    setBusy(true);
    onBusy(true);
    try {
      await makeVault(() => createVaultDependencies.create(password));
    } catch (caught) {
      const next = formProblem(caught);
      setFailure(next.text);
      setProblem(next);
      pendingFocus.current = buttonRef;
    } finally {
      running.current = false;
      setBusy(false);
      onBusy(false);
    }
  }

  const typing = (set: (value: string) => void) => (value: string) => {
    set(value);
    setProblem(null);
  };
  return {
    password,
    confirm,
    busy,
    failure,
    onSubmit,
    edit: { password: typing(setPassword), confirm: typing(setConfirm) },
    elsewhere: problem?.elsewhere === true,
    saysFor: (field: Problem["field"]) =>
      problem?.field === field ? problem.text : null,
  };
}

/** What stopped the whole form, and the way on when a vault is already here. */
function FormSays({
  text,
  elsewhere,
}: {
  text: ReturnType<ReturnType<typeof useCreateVault>["saysFor"]>;
  elsewhere: boolean;
}) {
  return (
    <>
      <p className="hint door__problem" aria-live="polite">
        {text}
      </p>
      {elsewhere ? (
        <button
          type="button"
          className="unlock__switch"
          onClick={createVaultDependencies.reload}
        >
          Go to my vault
        </button>
      ) : null}
    </>
  );
}

export function CreateVaultForm({
  passwordRef,
  disabled,
  onBusy,
}: {
  /** The screen lands the keyboard here. */
  passwordRef: RefObject<HTMLInputElement | null>;
  /** Another road is under way. */
  disabled: boolean;
  onBusy: (busy: boolean) => void;
}) {
  const passwordTarget = useGuideTarget<HTMLInputElement>(
    "unlock.create-password",
  );
  const confirmTarget = useGuideTarget<HTMLInputElement>(
    "unlock.create-confirm",
  );
  const createTarget = useGuideTarget<HTMLButtonElement>("unlock.create");
  const confirmRef = useRef<HTMLInputElement | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const [reveal, setReveal] = useState(false);
  const form = useCreateVault(
    { passwordRef, confirmRef, buttonRef },
    disabled,
    onBusy,
  );
  const { password, confirm, busy, edit, saysFor } = form;
  const locked = busy || disabled;
  return (
    <form
      className="door__form"
      aria-labelledby="door-title"
      noValidate
      onSubmit={(event) => void form.onSubmit(event)}
    >
      <PasswordField
        id="new-password"
        label="Password"
        value={password}
        problem={saysFor("password")}
        hint={`${MIN_MASTER_PASSWORD_LENGTH} characters or more. Three or four words together work well.`}
        reveal={reveal}
        disabled={locked}
        inputRef={(element) => {
          passwordRef.current = element;
          passwordTarget(element);
        }}
        onChange={edit.password}
        onReveal={() => setReveal((shown) => !shown)}
      />
      <PasswordField
        id="new-password-again"
        label="Type it again"
        value={confirm}
        problem={saysFor("confirm")}
        reveal={reveal}
        disabled={locked}
        inputRef={(element) => {
          confirmRef.current = element;
          confirmTarget(element);
        }}
        onChange={edit.confirm}
      />
      <p className="door__note">
        We can’t reset this for you. Only this password opens your vault. Next,
        you can save a recovery key. The usual features are turned on for you,
        and Settings can change them.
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
      <FormSays text={saysFor("form")} elsewhere={form.elsewhere} />
      <FailureNotice
        id="front-door:create"
        title="Create vault"
        message={form.failure}
      />
    </form>
  );
}
