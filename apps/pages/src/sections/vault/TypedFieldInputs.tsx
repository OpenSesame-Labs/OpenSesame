import { fieldFormatterFor } from "@opensesame/app-core/lib/vault/field-formatters/index.js";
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
  type FieldValues,
} from "@opensesame/vault-item-types";
import { RevealButton } from "../../components/FieldRow.js";
import { IconPlus, IconX } from "../../components/Icons.js";
import { BlobInput } from "./BlobField.js";
import { CountrySelect, FormattedTextInput } from "./formatted-field.js";
import { fieldFormatterContext } from "./typed-field-display.js";

export type ChangeField = (fieldId: string, value: FieldValue) => void;

export function FieldControl({
  typeId,
  field,
  value,
  values,
  revealed,
  toggle,
  onChange,
}: {
  typeId: string;
  field: FieldDefinition;
  value: FieldValue | undefined;
  values: FieldValues;
  revealed: ReadonlySet<string>;
  toggle: (key: string) => void;
  onChange: ChangeField;
}) {
  const spec = FIELD_TYPES[field.type];
  if (spec.valueKind === "record") {
    return (
      <RecordInput
        typeId={typeId}
        field={field}
        parts={asParts(value)}
        values={values}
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
        typeId={typeId}
        field={field}
        entries={asList(value)}
        values={values}
        onChange={(next) => onChange(field.id, next)}
      />
    );
  }
  return (
    <ScalarInput
      typeId={typeId}
      field={field}
      value={asText(value)}
      values={values}
      revealed={revealed.has(field.id)}
      onToggle={() => toggle(field.id)}
      onChange={(next) => onChange(field.id, next)}
    />
  );
}

export function ScalarInput({
  typeId,
  field,
  value,
  values,
  revealed,
  onToggle,
  onChange,
}: {
  typeId: string;
  field: FieldDefinition;
  value: string;
  values: FieldValues;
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
        autoComplete="off"
        maxLength={fieldMaxLength(field)}
        value={value}
        placeholder={field.placeholder}
        onChange={(event) => onChange(event.target.value)}
      />
    );
  }
  if (field.type === "country") {
    return <CountrySelect id={field.id} value={value} onChange={onChange} />;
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
    <FormattedTextInput
      id={field.id}
      type={inputType(field, revealed)}
      canonical={value}
      formatter={fieldFormatterFor(typeId, field.id)}
      context={fieldFormatterContext(values)}
      maxLength={fieldMaxLength(field)}
      placeholder={field.placeholder}
      spellCheck={false}
      autoComplete="off"
      onChange={onChange}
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
  typeId,
  field,
  entries,
  values,
  onChange,
}: {
  typeId: string;
  field: FieldDefinition;
  entries: string[];
  values: FieldValues;
  onChange: (next: string[]) => void;
}) {
  const formatter = fieldFormatterFor(typeId, field.id);
  const context = fieldFormatterContext(values);
  return (
    <>
      {entries.map((entry, index) => (
        <div
          className="editor__inline"
          // A repeated row has no identity of its own: the definition format
          // deliberately has no field for one, so position is what there is.
          // biome-ignore lint/suspicious/noArrayIndexKey: position is the row's identity
          key={`${field.id}-${index}`}
        >
          <FormattedTextInput
            id={`${field.id}.${index}`}
            ariaLabel={`${field.label} ${index + 1}`}
            canonical={entry}
            formatter={formatter}
            context={context}
            maxLength={fieldMaxLength(field)}
            spellCheck={false}
            autoComplete="off"
            onChange={(next) =>
              onChange(
                entries.map((current, position) =>
                  position === index ? next : current,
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
              onChange(entries.filter((_, position) => position !== index))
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
        onClick={() => onChange([...entries, ""])}
      >
        <IconPlus size={15} />
      </button>
    </>
  );
}

export function RecordInput({
  typeId,
  field,
  parts,
  values,
  revealedParts,
  onToggle,
  onChange,
}: {
  typeId: string;
  field: FieldDefinition;
  parts: Record<string, string>;
  values: FieldValues;
  revealedParts: ReadonlySet<string>;
  onToggle: (partKey: string) => void;
  onChange: (next: Record<string, string>) => void;
}) {
  const context = fieldFormatterContext(values, { fieldId: field.id, parts });
  return (
    <div className="editor__grid">
      {FIELD_TYPES[field.type].parts.map((part) => {
        const key = `${field.id}.${part.id}`;
        const revealed = revealedParts.has(key);
        const input = (
          <FormattedTextInput
            id={key}
            type={part.concealed ? (revealed ? "text" : "password") : undefined}
            canonical={parts[part.id] ?? ""}
            formatter={fieldFormatterFor(typeId, field.id, part.id)}
            context={context}
            maxLength={partMaxLength(field, part)}
            spellCheck={false}
            autoComplete="off"
            onChange={(next) => onChange({ ...parts, [part.id]: next })}
          />
        );
        return (
          <div className="field" key={key}>
            <label htmlFor={key}>{part.label}</label>
            {part.concealed ? (
              <div className="editor__inline editor__inline--adorned">
                {input}
                <RevealButton
                  revealed={revealed}
                  label={part.label.toLowerCase()}
                  onToggle={() => onToggle(key)}
                />
              </div>
            ) : (
              input
            )}
          </div>
        );
      })}
    </div>
  );
}
