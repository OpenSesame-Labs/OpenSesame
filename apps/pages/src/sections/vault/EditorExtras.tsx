import { FIELD_LIMITS } from "@opensesame/app-core/lib/vault/field-limits.js";
import {
  type CustomField,
  type VaultItem,
  itemTypeId,
  newId,
} from "@opensesame/vault-core";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import {
  IconEye,
  IconEyeOff,
  IconPlus,
  IconX,
} from "../../components/Icons.js";
import { focusFieldWithoutJitter } from "./focus-field-without-jitter.js";
import { Scanned } from "./ScanFillControl.js";

/**
 * The keyboard goes to the row just added. Left on the add key, the letters
 * typed next are the shell's shortcuts, and `g i` leaves the editor.
 *
 * The row and the caret land in one layout pass. A ref callback runs before
 * layout, and iOS then scrolls to a box that is about to grow. The pending
 * min-height stays through the layout read and the focus; it comes off on
 * the next frame, after that box has been painted.
 */
export function useLandOnAdded() {
  const waiting = useRef<string | null>(null);
  const landed = useRef<string | null>(null);
  const fields = useRef(new Map<string, HTMLElement>());
  useLayoutEffect(() => {
    const id = waiting.current;
    if (id === null || landed.current === id) return;
    const node = fields.current.get(id);
    if (node === undefined || !node.isConnected) return;
    const row = node.closest(".editor__uri");
    // Read the reserved box before focus. Removing `editor__uri--pending`
    // in this pass collapses the min-height before iOS measures the caret.
    if (row !== null) void row.getBoundingClientRect();
    focusFieldWithoutJitter(node);
    landed.current = id;
    const drop = () => {
      if (waiting.current === id) waiting.current = null;
      row?.classList.remove("editor__uri--pending");
    };
    const view = node.ownerDocument.defaultView;
    if (view === null) {
      drop();
      return;
    }
    view.requestAnimationFrame(drop);
  });
  return {
    added: (id: string) => {
      waiting.current = id;
    },
    /**
     * Reserve the new row's height for the commit that mounts it.
     * Address rows take `editor__uri--address` so the stacked min-height
     * stays off custom fields, which share `editor__uri`.
     */
    rowClass: (id: string, kind?: "address") => {
      const classes = ["editor__uri"];
      if (kind === "address") classes.push("editor__uri--address");
      if (waiting.current === id) classes.push("editor__uri--pending");
      return classes.join(" ");
    },
    on: (id: string) => (node: HTMLInputElement | null) => {
      if (node === null) {
        fields.current.delete(id);
        return;
      }
      fields.current.set(id, node);
    },
  };
}

export function OptionalField({
  present,
  command,
  onAdd,
  children,
}: {
  present: boolean;
  command: string;
  onAdd?: () => void;
  children: ReactNode;
}) {
  const initiallyPresent = useRef(present);
  const [added, setAdded] = useState(false);
  const field = useRef<HTMLDivElement>(null);
  // Layout, not passive: the production build renders through preact/compat,
  // whose passive effects flush a frame after the reveal — leaving the field
  // visible but unfocused. The focus must land in the same commit.
  useLayoutEffect(() => {
    if (!added) return;
    focusFieldWithoutJitter(
      field.current?.querySelector<HTMLElement>("input, textarea, select"),
    );
  }, [added]);
  // The + is the action and the word is the field it adds (a choice, not a
  // verb); absent fields flow onto one row instead of one row each.
  if (!initiallyPresent.current && !present && !added)
    return (
      <button
        type="button"
        className="btn btn--sm editor__optional choice"
        aria-label={command}
        title={command}
        onClick={() => {
          onAdd?.();
          setAdded(true);
        }}
      >
        <IconPlus size={15} />
        {command.replace(/^Add /, "")}
      </button>
    );
  return <div ref={field}>{children}</div>;
}

/** Group heading with its one action beside it: a label and a + key. */
export function GroupAdd({
  label,
  action,
  onAdd,
}: {
  label: string;
  action: string;
  onAdd: () => void;
}) {
  return (
    <span className="label editor__grouplabel">
      {label}
      <button
        type="button"
        className="icon-btn icon-btn--sm"
        aria-label={action}
        title={action}
        onClick={onAdd}
      >
        <IconPlus size={15} />
      </button>
    </span>
  );
}

function CustomFields({
  draft,
  onChange: patch,
}: {
  draft: VaultItem;
  onChange: (changes: Partial<VaultItem>) => void;
}) {
  function setField(id: string, changes: Partial<CustomField>) {
    patch({
      fields: draft.fields.map((field) =>
        field.id === id ? { ...field, ...changes } : field,
      ),
    });
  }
  const landing = useLandOnAdded();
  function addField() {
    const id = newId();
    landing.added(id);
    patch({
      fields: [...draft.fields, { id, name: "", value: "", hidden: false }],
    });
  }
  return (
    <OptionalField
      present={draft.fields.length > 0}
      command="Add custom field"
      onAdd={addField}
    >
      <div className="field">
        <GroupAdd label="Custom fields" action="Add field" onAdd={addField} />
        {draft.fields.map((field) => (
          <div className={landing.rowClass(field.id)} key={field.id}>
            <input
              ref={landing.on(field.id)}
              value={field.name}
              placeholder="Field name"
              aria-label="Field name"
              maxLength={FIELD_LIMITS.label}
              onChange={(event) =>
                setField(field.id, { name: event.target.value })
              }
            />
            <input
              type={field.hidden ? "password" : "text"}
              value={field.value}
              placeholder="Value"
              aria-label="Field value"
              maxLength={FIELD_LIMITS.text}
              onChange={(event) =>
                setField(field.id, { value: event.target.value })
              }
            />
            <div className="editor__inline">
              <button
                type="button"
                className={`icon-btn${field.hidden ? " is-on" : ""}`}
                aria-pressed={field.hidden}
                aria-label="Conceal this field"
                title="Conceal this field"
                onClick={() => setField(field.id, { hidden: !field.hidden })}
              >
                {field.hidden ? (
                  <IconEyeOff size={17} />
                ) : (
                  <IconEye size={17} />
                )}
              </button>
              <button
                type="button"
                className="icon-btn"
                aria-label={`Remove ${field.name || "field"}`}
                onClick={() =>
                  patch({
                    fields: draft.fields.filter(
                      (candidate) => candidate.id !== field.id,
                    ),
                  })
                }
              >
                <IconX size={17} />
              </button>
            </div>
          </div>
        ))}
      </div>
    </OptionalField>
  );
}

export function EditorExtras({
  draft,
  onChange: patch,
}: {
  draft: VaultItem;
  onChange: (changes: Partial<VaultItem>) => void;
}) {
  return (
    <>
      <OptionalField
        present={draft.kind === "note" || Boolean(draft.notes)}
        command="Add notes"
      >
        <div className="field">
          <label htmlFor="notes">Notes</label>
          <Scanned
            fieldId="notes"
            label="notes"
            typeId={itemTypeId(draft)}
            kind={draft.kind}
            tall
          >
            <textarea
              id="notes"
              maxLength={FIELD_LIMITS.text}
              value={draft.notes}
              rows={draft.kind === "note" ? 12 : 4}
              onChange={(event) => patch({ notes: event.target.value })}
            />
          </Scanned>
        </div>
      </OptionalField>

      <CustomFields draft={draft} onChange={patch} />
    </>
  );
}
