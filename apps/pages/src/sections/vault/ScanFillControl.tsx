/**
 * Scan triggers for the item editor.
 *
 * One labeled control for the whole item, and a small key beside a field.
 * The file input is the camera on iOS Safari: `capture="environment"` asks
 * for the rear camera, and a tap opens the picker. Apply on the preview
 * sheet is what writes the draft.
 */

import type { ItemTypeDefinition } from "@opensesame/vault-item-types";
import {
  type ChangeEvent,
  type ReactNode,
  createContext,
  useContext,
  useRef,
} from "react";
import { IconKey } from "../../components/IconKey.js";
import { IconCamera } from "../../components/Icons.js";
import { ScanFillPreviewSheet } from "./ScanFillPreviewSheet.js";
import {
  type AppliedScanField,
  type ScanFillSession,
  type ScanTarget,
  useScanFill,
  useScanFillEnabled,
} from "./use-scan-fill.js";

const ScanFillContext = createContext<ScanFillSession | null>(null);

export function ScanFillProvider({
  typeId,
  kind,
  itemId,
  definition,
  disabled = false,
  onApply,
  children,
}: {
  typeId: string;
  kind: string;
  itemId: string;
  definition?: ItemTypeDefinition;
  disabled?: boolean;
  onApply: (fields: readonly AppliedScanField[]) => void;
  children: ReactNode;
}) {
  const enabled = useScanFillEnabled();
  const scan = useScanFill({
    typeId,
    kind,
    itemId,
    definition,
    disabled,
    onApply,
  });
  if (!enabled) return children;
  return (
    <ScanFillContext.Provider value={scan.session}>
      {children}
      {scan.preview ? (
        <ScanFillPreviewSheet
          key={scan.preview.id}
          rows={scan.preview.rows}
          onApply={scan.commit}
          onCancel={scan.dismiss}
        />
      ) : null}
    </ScanFillContext.Provider>
  );
}

function useSession(): ScanFillSession | null {
  return useContext(ScanFillContext);
}

export function ScanFillEditorControl() {
  const enabled = useScanFillEnabled();
  if (!enabled) return null;
  return <ScanTrigger labeled label="Scan" />;
}

export function ScanFillFieldControl({
  fieldId,
  label,
  typeId,
  kind,
}: {
  fieldId: string;
  label: string;
  typeId?: string;
  kind?: string;
}) {
  const enabled = useScanFillEnabled();
  if (!enabled) return null;
  return (
    <ScanTrigger label={`Scan ${label}`} target={{ fieldId, typeId, kind }} />
  );
}

/**
 * The field's control, and a scan key beside it when scan-to-fill is on.
 * With the capability off, the children render exactly as they did before.
 */
export function Scanned({
  fieldId,
  label,
  typeId,
  kind,
  tall = false,
  children,
}: {
  fieldId: string;
  label: string;
  typeId?: string;
  kind?: string;
  tall?: boolean;
  children: ReactNode;
}) {
  const enabled = useScanFillEnabled();
  if (!enabled) return children;
  const align = tall ? " editor__inline--scan" : "";
  return (
    <div className={`editor__inline${align}`}>
      {children}
      <ScanFillFieldControl
        fieldId={fieldId}
        label={label}
        typeId={typeId}
        kind={kind}
      />
    </div>
  );
}

function ScanTrigger({
  label,
  labeled = false,
  target,
}: {
  label: string;
  labeled?: boolean;
  target?: ScanTarget;
}) {
  const session = useSession();
  const inputRef = useRef<HTMLInputElement>(null);
  if (!session) return null;
  const disabled = session.disabled || session.busy;
  const open = () => inputRef.current?.click();
  const onFile = (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0] ?? null;
    input.value = "";
    if (file) session.scan(file, target);
  };
  return (
    <span className="scan-fill">
      {labeled ? (
        <button
          type="button"
          className="icon-btn scan-fill__open"
          aria-label="Scan"
          title="Scan"
          disabled={disabled}
          aria-busy={session.busy || undefined}
          onClick={open}
        >
          <IconCamera size={18} />
          <span aria-hidden="true">Scan</span>
        </button>
      ) : (
        <IconKey
          small
          label={label}
          disabled={disabled}
          aria-busy={session.busy || undefined}
          onClick={open}
        >
          <IconCamera size={15} />
        </IconKey>
      )}
      <input
        ref={inputRef}
        className="visually-hidden"
        tabIndex={-1}
        aria-hidden="true"
        type="file"
        accept="image/*"
        capture="environment"
        onChange={onFile}
      />
    </span>
  );
}
