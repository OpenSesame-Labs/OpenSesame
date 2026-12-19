import { FIELD_LIMITS } from "@opensesame/app-core/lib/vault/field-limits.js";
import { IconKey } from "../../components/IconKey.js";
import { IconEye, IconEyeOff } from "../../components/Icons.js";

/** A secret item's one value, hidden until the person asks to see it. */
export function SecretValueField({
  value,
  reveal,
  onReveal,
  onChange,
}: {
  value: string;
  reveal: boolean;
  onReveal: () => void;
  onChange: (value: string) => void;
}) {
  return (
    <div className="editor__grid">
      <div className="field">
        <label htmlFor="secret-value">Secret value</label>
        <div className="editor__inline editor__inline--adorned">
          <input
            id="secret-value"
            type={reveal ? "text" : "password"}
            autoComplete="off"
            spellCheck={false}
            maxLength={FIELD_LIMITS.secret}
            value={value}
            onChange={(event) => onChange(event.target.value)}
          />
          <IconKey
            label={reveal ? "Hide secret" : "Show secret"}
            onClick={onReveal}
          >
            {reveal ? <IconEyeOff size={17} /> : <IconEye size={17} />}
          </IconKey>
        </div>
      </div>
    </div>
  );
}
