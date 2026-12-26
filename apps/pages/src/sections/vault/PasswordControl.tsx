import { signalRecommendation } from "@opensesame/app-core/lib/recommendations.js";
import { FIELD_LIMITS } from "@opensesame/app-core/lib/vault/field-limits.js";
import { setEditorPasswordCommitted } from "@opensesame/app-core/tutorial/registry/state.js";
import { reportGuideActivation } from "@opensesame/app-core/tutorial/registry/targets.js";
import type { PasswordMethod } from "@opensesame/vault-core";
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { FailureNotice } from "../../components/FailureNotice.js";
import { IconKey } from "../../components/IconKey.js";
import {
  IconEye,
  IconEyeOff,
  IconRefresh,
  IconSettings,
} from "../../components/Icons.js";
import { StatusMark } from "../../components/StatusMark.js";
import {
  refreshGuideTextReady,
  useGuideTextTarget,
} from "../../tutorial/registry/guide-text-ready.js";
import {
  useGuideTarget,
  useGuideTargetPair,
} from "../../tutorial/registry/react.jsx";
import {
  hasNoGeneratedPassword,
  holdValue,
  regenerate,
  rotate,
  shownPassword,
  switchGenerator,
} from "./account-secrets.js";

const GENERATED = new Set(["rules", "passphrase", "derived"]);
const GENERATION_FAILURE =
  "Could not generate a password. Check the password options and try again.";
const EMPTY_PEPPER_FAILURE =
  "Pepper position leaves no password to copy. Set the pepper position to end or turn off Include pepper, then generate again.";

function attemptGeneration(
  method: PasswordMethod,
): { made: PasswordMethod } | { error: string } {
  // A new derived method keeps no root until one is asked for. The first
  // generate mints it; later generates rotate the counter.
  if (method.generator.id === "derived" && method.secret.trim() === "") {
    const minted = switchGenerator(method, "derived");
    if (shownPassword(minted)) return { made: minted };
    return { error: GENERATION_FAILURE };
  }
  const made =
    method.generator.id === "derived" ? rotate(method) : regenerate(method);
  if (made && shownPassword(made)) return { made };
  return {
    error:
      made && hasNoGeneratedPassword(made)
        ? EMPTY_PEPPER_FAILURE
        : GENERATION_FAILURE,
  };
}

/**
 * The password itself: typed, generated or computed, with its reveal,
 * regenerate and options keys inside its rule. An algorithmic password is computed from its root, and its
 * key rotates it. What is shown is what the product produces before the
 * person's own pepper, if the method includes one (ADR 0174). Typing over a
 * generated one is choosing to type it, so it becomes typed.
 */
export function PasswordControl({
  method,
  onEdit,
  options,
  accountId = "",
}: {
  method: PasswordMethod;
  onEdit: (next: PasswordMethod) => void;
  /** Changes when the editor opens another item without unmounting this field. */
  accountId?: string;
  /** The key that opens the generator's options, and whether they are open. */
  options: { open: boolean; controls: string; onToggle: () => void };
}) {
  const [reveal, setReveal] = useState(false);
  const [generationFailure, setGenerationFailure] = useState<{
    generator: PasswordMethod["generator"];
    message: string;
  } | null>(null);
  const generateRef = useGuideTarget<HTMLButtonElement>(
    "editor.generate-password",
    { activation: "manual" },
  );
  const passwordGuide = useGuideTextTarget<HTMLInputElement>(
    "item.editor.password",
  );
  const passwordField = useRef<HTMLInputElement | null>(null);
  const shown = shownPassword(method);
  const bindPassword = useCallback(
    (element: HTMLInputElement | null) => {
      passwordField.current = element;
      passwordGuide(element);
    },
    [passwordGuide],
  );
  useLayoutEffect(() => {
    const field = passwordField.current;
    if (field && field.value === shown) refreshGuideTextReady(field);
  }, [shown]);
  // The editor form is reused. Unmount is not the only time the next account
  // opens, and a cleared secret must not stay committed until blur.
  useLayoutEffect(() => {
    setEditorPasswordCommitted(false);
    return () => setEditorPasswordCommitted(false);
  }, [accountId]);
  const commitPassword = (value: string) => {
    setEditorPasswordCommitted(value.trim() !== "");
  };
  const optionsRef = useGuideTargetPair<HTMLButtonElement>(
    "editor.password-options",
    options.open ? "editor.password-options-open" : undefined,
  );
  const { generator } = method;
  const generationFailed =
    generationFailure?.generator === generator &&
    (generationFailure.message !== EMPTY_PEPPER_FAILURE ||
      hasNoGeneratedPassword(method));
  return (
    <div className="editor__inline editor__inline--adorned">
      <input
        id={`${method.id}-password`}
        ref={bindPassword}
        type={reveal ? "text" : "password"}
        autoComplete="new-password"
        spellCheck={false}
        maxLength={FIELD_LIMITS.secret}
        placeholder="Enter a password or tap generate"
        value={shown}
        onChange={(event) => {
          const value = event.target.value;
          onEdit(holdValue(method, value));
          if (value.trim() === "") setEditorPasswordCommitted(false);
        }}
        onBlur={(event) => {
          // Leaving the field finishes the step. A keystroke must not: that
          // activation moves focus to the next control mid-word.
          commitPassword(event.currentTarget.value);
        }}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
          const value = event.currentTarget.value;
          // Enter finishes the typing step. A committed password must not
          // also submit the editor form on that same key.
          if (value.trim() !== "") event.preventDefault();
          commitPassword(value);
        }}
      />
      <IconKey
        label={reveal ? "Hide password" : "Show password"}
        aria-pressed={reveal}
        onClick={() => setReveal((on) => !on)}
      >
        {reveal ? <IconEyeOff size={17} /> : <IconEye size={17} />}
      </IconKey>
      {GENERATED.has(generator.id) ? (
        <IconKey
          label="Generate another password"
          keyRef={generateRef}
          data-guide-pepper-recovery={
            generationFailed &&
            generationFailure.message === EMPTY_PEPPER_FAILURE
              ? "generate"
              : undefined
          }
          onClick={() => {
            const result = attemptGeneration(method);
            if ("error" in result) {
              setGenerationFailure({ generator, message: result.error });
              return;
            }
            onEdit(result.made);
            setReveal(true);
            setGenerationFailure(null);
            signalRecommendation("password.generated");
            reportGuideActivation("editor.generate-password");
            setEditorPasswordCommitted(true);
          }}
        >
          <IconRefresh size={17} />
        </IconKey>
      ) : null}
      {generationFailed ? (
        <span className="editor__generation-status">
          <StatusMark tone="err" label={generationFailure.message} />
        </span>
      ) : null}
      <IconKey
        label="Password options"
        keyRef={optionsRef}
        aria-expanded={options.open}
        aria-controls={options.controls}
        onClick={options.onToggle}
      >
        <IconSettings size={17} />
      </IconKey>
      <FailureNotice
        id={`password-generation:${method.id}`}
        title="Password"
        message={generationFailed ? generationFailure.message : null}
        occurrence={generationFailure}
        clearOnUnmount
      />
    </div>
  );
}
