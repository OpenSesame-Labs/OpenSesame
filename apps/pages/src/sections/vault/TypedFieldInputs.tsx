import {
  asList,
  asParts,
  asText,
  fieldMaxLength,
  inputType,
  partMaxLength,
} from "@opensesame/app-core/sections/vault/typed-field-inputs-model.js";
import {
  FIELD_TYPES,
  type FieldDefinition,
  type FieldValue,
} from "@opensesame/vault-item-types";
import { RevealButton } from "../../components/FieldRow.js";
import { IconPlus, IconX } from "../../components/Icons.js";
import { BlobInput } from "./BlobField.js";

export type ChangeField = (fieldId: string, value: FieldValue) => void;

export function FieldControl({
  field,
  value,
  revealed,
  toggle,
  onChange,
}: {
  field: FieldDefinition;
  value: FieldValue | undefined;
  revealed: ReadonlySet<string>;
  toggle: (key: string) => void;
  onChange: ChangeField;
}) {
  const spec = FIELD_TYPES[field.type];
  if (spec.valueKind === "record") {
    return (
      <RecordInput
        field={field}
        parts={asParts(value)}
        revealedParts={revealed}
        onToggle={toggle}
        onChange={(next) => onChange(field.id, next)}
      />
    );
  }
  if (field.type === "blob") {
    return (
      <BlobInput
        id={field.id}
        value={asText(value)}
        onChange={(next) => onChange(field.id, next)}
      />
    );
  }
  if (field.multiple === true) {
    return (
      <RepeatingInput
        field={field}
        values={asList(value)}
        onChange={(next) => onChange(field.id, next)}
      />
    );
  }
  return (
    <ScalarInput
      field={field}
      value={asText(value)}
      revealed={revealed.has(field.id)}
      onToggle={() => toggle(field.id)}
      onChange={(next) => onChange(field.id, next)}
    />
  );
}

export function ScalarInput({
  field,
  value,
  revealed,
  onToggle,
  onChange,
}: {
  field: FieldDefinition;
  value: string;
  revealed: boolean;
  onToggle: () => void;
  onChange: (next: string) => void;
}) {
  const spec = FIELD_TYPES[field.type];
  if (spec.multiline) {
    return (
      <textarea
        id={field.id}
        rows={4}
        spellCheck={false}
        maxLength={fieldMaxLength(field)}
        value={value}
        placeholder={field.placeholder}
        onChange={(event) => onChange(event.target.value)}
      />
    );
  }
  if (field.type === "select") {
    return (
      <select
        id={field.id}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        <option value="">—</option>
        {(field.options ?? []).map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
    );
  }
  if (field.type === "boolean") {
    return (
      <input
        id={field.id}
        type="checkbox"
        checked={value === "true"}
        onChange={(event) => onChange(event.target.checked ? "true" : "")}
      />
    );
  }
  const input = (
    <input
      id={field.id}
      type={inputType(field, revealed)}
      autoComplete="off"
      spellCheck={false}
      maxLength={fieldMaxLength(field)}
      value={value}
      placeholder={field.placeholder}
      onChange={(event) => onChange(event.target.value)}
    />
  );
  if (!spec.concealed) return input;
  return (
    <div className="editor__inline editor__inline--adorned">
      {input}
      <RevealButton
        revealed={revealed}
        label={field.label.toLowerCase()}
        onToggle={onToggle}
      />
    </div>
  );
}

export function RepeatingInput({
  field,
  values,
  onChange,
}: {
  field: FieldDefinition;
  values: string[];
  onChange: (next: string[]) => void;
}) {
  return (
    <>
      {values.map((entry, index) => (
        <div
          className="editor__inline"
          // A repeated row has no identity of its own: the definition format
          // deliberately has no field for one, so position is what there is.
          key={`${field.id}-${
            // biome-ignore lint/suspicious/noArrayIndexKey: pre-existing; newly reported by Biome 2. Changing list keys changes reconciliation, tracked as follow-up
            index
          }`}
        >
          <input
            aria-label={`${field.label} ${index + 1}`}
            autoComplete="off"
            spellCheck={false}
            maxLength={fieldMaxLength(field)}
            value={entry}
            onChange={(event) =>
              onChange(
                values.map((current, position) =>
                  position === index ? event.target.value : current,
                ),
              )
            }
          />
          <button
            type="button"
            className="icon-btn"
            aria-label={`Remove ${field.label} ${index + 1}`}
            title="Remove"
            onClick={() =>
              onChange(values.filter((_, position) => position !== index))
            }
          >
            <IconX size={15} />
          </button>
        </div>
      ))}
      <button
        type="button"
        className="icon-btn icon-btn--sm"
        aria-label={`Add ${field.label.toLowerCase()}`}
        title={`Add ${field.label.toLowerCase()}`}
        onClick={() => onChange([...values, ""])}
      >
        <IconPlus size={15} />
      </button>
    </>
  );
}

export function RecordInput({
  field,
  parts,
  revealedParts,
  onToggle,
  onChange,
}: {
  field: FieldDefinition;
  parts: Record<string, string>;
  revealedParts: ReadonlySet<string>;
  onToggle: (partKey: string) => void;
  onChange: (next: Record<string, string>) => void;
}) {
  return (
    <div className="editor__grid">
      {FIELD_TYPES[field.type].parts.map((part) => {
        const key = `${field.id}.${part.id}`;
        const revealed = revealedParts.has(key);
        return (
          <div className="field" key={key}>
            <label htmlFor={key}>{part.label}</label>
            {part.concealed ? (
              <div className="editor__inline editor__inline--adorned">
                <input
                  id={key}
                  type={revealed ? "text" : "password"}
                  autoComplete="off"
                  maxLength={partMaxLength(field, part)}
                  value={parts[part.id] ?? ""}
                  onChange={(event) =>
                    onChange({ ...parts, [part.id]: event.target.value })
                  }
                />
                <RevealButton
                  revealed={revealed}
                  label={part.label.toLowerCase()}
                  onToggle={() => onToggle(key)}
                />
              </div>
            ) : (
              <input
                id={key}
                autoComplete="off"
                maxLength={partMaxLength(field, part)}
                value={parts[part.id] ?? ""}
                onChange={(event) =>
                  onChange({ ...parts, [part.id]: event.target.value })
                }
              />
            )}
          </div>
        );
      })}
    </div>
  );
}
