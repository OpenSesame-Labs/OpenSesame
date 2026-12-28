import type { PasswordMethod } from "@opensesame/vault-core";
import { useState } from "react";
import { StatusMark } from "../../components/StatusMark.js";
import { useGuideTarget } from "../../tutorial/registry/react.jsx";
import { setPepper, setPepperAt } from "./account-secrets.js";

/**
 * *Type part of the password yourself* (ADR 0174). The password this method produces is then
 * incomplete on purpose: the person adds a secret of their own where they use
 * it, and the product is never asked for it and never keeps it. Turning it on
 * draws one more field, where the pepper goes, written like a Python index (end,
 * `3`, `-2`, `2:5`); it is absent until it is wanted.
 */
export function PepperCheck({
  method,
  onEdit,
}: {
  method: PasswordMethod;
  onEdit: (next: PasswordMethod) => void;
}) {
  const [text, setText] = useState(method.pepperAt ?? "");
  const [invalid, setInvalid] = useState(false);
  const guideRef = useGuideTarget<HTMLDivElement>("editor.pepper-options");
  return (
    <div ref={guideRef} className="editor__pepper-options">
      <div className="field">
        <label className="check editor__pepper-check">
          <input
            type="checkbox"
            checked={method.pepper}
            onChange={(event) => {
              setInvalid(false);
              onEdit(setPepper(method, event.target.checked));
            }}
          />
          <span>Type part of the password yourself</span>
        </label>
      </div>
      {method.pepper ? (
        <div className="field">
          <label htmlFor={`${method.id}-pepper-at`}>
            Where to type your part
          </label>
          <div className="editor__inline">
            <input
              id={`${method.id}-pepper-at`}
              autoComplete="off"
              spellCheck={false}
              placeholder="end"
              title="Enter a position, never your secret. Use end, 0 for the start, -2 before the last two characters, or 2:5 to replace characters 3 through 5."
              value={text}
              onChange={(event) => {
                setText(event.target.value);
                const next = setPepperAt(method, event.target.value);
                setInvalid(next === null);
                if (next !== null) onEdit(next);
              }}
            />
            {invalid ? (
              <StatusMark
                tone="err"
                label="Not a position: try end, 3, -2 or 2:5"
              />
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
