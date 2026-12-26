import { setGuideTextReady } from "@opensesame/app-core/tutorial/registry/state.js";
import { type Ref, useEffect } from "react";

/** Confirmation for a new device PIN. */
export function PinConfirmation({
  value,
  onChange,
  inputRef,
  reveal,
  disabled,
  mismatch,
  ready,
}: {
  value: string;
  onChange: (value: string) => void;
  inputRef: Ref<HTMLInputElement>;
  reveal: boolean;
  disabled: boolean;
  mismatch: boolean;
  ready: boolean;
}) {
  useEffect(() => {
    setGuideTextReady("unlock.seal-pin-confirm", ready);
    return () => setGuideTextReady("unlock.seal-pin-confirm", false);
  }, [ready]);
  return (
    <div className="field">
      <label htmlFor="confirm">Confirm PIN</label>
      <input
        id="confirm"
        ref={inputRef}
        type={reveal ? "text" : "password"}
        inputMode="numeric"
        autoComplete="new-password"
        value={value}
        aria-invalid={mismatch ? true : undefined}
        aria-describedby={mismatch ? "confirm-pin-hint" : undefined}
        data-guide-pin-ready={ready}
        data-guide-text-ready={ready ? "true" : "false"}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      />
      {mismatch ? (
        <p id="confirm-pin-hint" className="hint" aria-live="polite">
          PINs do not match.
        </p>
      ) : null}
    </div>
  );
}
