/**
 * The fields a scan found, still editable. Apply writes them onto the draft.
 * Cancel, Escape, and the scrim leave the draft as it was.
 */

import { type ChangeEvent, useRef, useState } from "react";
import { FormCommit } from "../../components/FormCommit.js";
import { IconCamera, IconX } from "../../components/Icons.js";
import { useModalFocus } from "../../lib/modal-focus.js";
import {
  type AppliedScanField,
  type ScanFillPreviewRow,
  rowsToApplied,
} from "./use-scan-fill.js";

export function ScanFillPreviewSheet({
  rows,
  onApply,
  onCancel,
}: {
  rows: readonly ScanFillPreviewRow[];
  onApply: (fields: readonly AppliedScanField[]) => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState(rows);
  const sheetRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const firstRef = useRef<HTMLElement>(null);
  useModalFocus(true, sheetRef, firstRef, onCancel, closeRef);

  const setText = (index: number, value: string) => {
    setDraft((current) =>
      current.map((row, position) =>
        position === index && (row.kind === "text" || row.kind === "lines")
          ? { ...row, value }
          : row,
      ),
    );
  };
  const setPart = (index: number, partId: string, value: string) => {
    setDraft((current) =>
      current.map((row, position) => {
        if (position !== index || row.kind !== "parts") return row;
        return {
          ...row,
          parts: row.parts.map((part) =>
            part.id === partId ? { ...part, value } : part,
          ),
        };
      }),
    );
  };

  return (
    <div className="sheet-layer">
      <button
        type="button"
        className="scrim"
        aria-label="Close"
        onClick={onCancel}
      />
      <div
        ref={sheetRef}
        className="sheet"
        role="dialog"
        aria-label="Scanned fields"
        aria-modal="true"
      >
        <div className="sheet__head">
          <span className="sheet__mark" aria-hidden="true">
            <IconCamera size={18} />
          </span>
          <div className="sheet__grow">
            <h2>Scanned fields</h2>
          </div>
          <button
            ref={closeRef}
            type="button"
            className="icon-btn"
            aria-label="Cancel"
            title="Cancel"
            onClick={onCancel}
          >
            <IconX size={18} />
          </button>
        </div>
        <div className="sheet__body">
          <div className="scan-fill__preview">
            {draft.map((row, index) => (
              <PreviewField
                key={row.fieldId}
                row={row}
                bindFirst={
                  index === 0
                    ? (element) => {
                        firstRef.current = element;
                      }
                    : undefined
                }
                onText={(value) => setText(index, value)}
                onPart={(partId, value) => setPart(index, partId, value)}
              />
            ))}
            <FormCommit
              label="Apply"
              onClick={() => onApply(rowsToApplied(draft))}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

function PreviewField({
  row,
  bindFirst,
  onText,
  onPart,
}: {
  row: ScanFillPreviewRow;
  bindFirst?: (element: HTMLElement | null) => void;
  onText: (value: string) => void;
  onPart: (partId: string, value: string) => void;
}) {
  const low = row.confidence === "low";
  const className = low
    ? "field scan-fill__field scan-fill__field--low"
    : "field scan-fill__field";
  const describedBy = low ? `scan-fill-${row.fieldId}-confidence` : undefined;
  const hint = low ? (
    <p className="hint" id={describedBy}>
      Low confidence
    </p>
  ) : null;
  if (row.kind === "parts") {
    return (
      <div className={className}>
        <span className="label">{row.label}</span>
        {hint}
        {row.parts.map((part, index) => {
          const id = `scan-fill-${row.fieldId}-${part.id}`;
          return (
            <div className="field" key={part.id}>
              <label htmlFor={id}>{part.label}</label>
              <input
                id={id}
                ref={index === 0 ? bindFirst : undefined}
                autoComplete="off"
                autoCapitalize="off"
                spellCheck={false}
                aria-describedby={describedBy}
                value={part.value}
                onChange={(event) => onPart(part.id, event.target.value)}
              />
            </div>
          );
        })}
      </div>
    );
  }
  const id = `scan-fill-${row.fieldId}`;
  const shared = {
    id,
    ref: bindFirst,
    autoComplete: "off" as const,
    autoCapitalize: "off" as const,
    spellCheck: false as const,
    "aria-describedby": describedBy,
    value: row.value,
    onChange: (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      onText(event.target.value),
  };
  return (
    <div className={className}>
      <label htmlFor={id}>{row.label}</label>
      {hint}
      {row.kind === "lines" || row.multiline ? (
        <textarea {...shared} rows={4} />
      ) : (
        <input {...shared} />
      )}
    </div>
  );
}
