/**
 * Scan to fill on a new driving licence: the person picks or takes a photo
 * of the PDF417 barcode on the back, and the fields it holds fill the draft.
 * The picture is read on this device and kept only for that read; the draft
 * is not saved until the person saves it.
 */

import type { DraftAssistProps } from "@opensesame/app-core/lib/capabilities/runtime-contract.js";
import type { FieldValues } from "@opensesame/vault-item-types";
import { type ChangeEvent, useEffect, useRef, useState } from "react";
import { IconKey } from "../../components/IconKey.js";
import { IconCard } from "../../components/Icons.js";

/** The item type whose barcode this reads (AAMVA DL/ID). */
export const SCANNED_TYPE = "drivers-license";

/** Field values from a picture, or null when it holds no licence barcode. */
export async function readLicenceBarcode(
  picture: Blob,
): Promise<FieldValues | null> {
  const [barcode, aamva] = await Promise.all([
    import("@opensesame/app-core/lib/vault/scan-fill/barcode.js"),
    import("@opensesame/app-core/lib/vault/scan-fill/aamva.js"),
  ]);
  const payload = await barcode.decodePdf417FromImage(picture);
  const candidates = payload ? aamva.aamvaCandidatesFromText(payload) : null;
  if (!candidates || candidates.length === 0) return null;
  return Object.fromEntries(
    candidates.map((candidate) => [candidate.fieldId, candidate.value]),
  );
}

/** Tests replace `read`; the editor reads through it. */
export const scanBarcodeSeams = { read: readLicenceBarcode };

function filledText(count: number): string {
  const fields = count === 1 ? "1 field" : `${count} fields`;
  return `Filled ${fields} from the barcode. Check them before you save.`;
}

export function ScanBarcode({ typeId, onFill }: DraftAssistProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const live = useRef(true);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState("");
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  if (typeId !== SCANNED_TYPE || !onFill) return null;

  const onPicture = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const picture = input.files?.[0];
    // Cleared so the same photo can be picked again after a retake.
    input.value = "";
    if (!picture) return;
    setBusy(true);
    setOutcome("");
    try {
      const values = await scanBarcodeSeams.read(picture);
      if (!live.current) return;
      if (values) {
        onFill(values);
        setOutcome(filledText(Object.keys(values).length));
      } else {
        setOutcome(
          "No licence barcode found. Try a closer, sharper photo of the back of the card.",
        );
      }
    } catch {
      if (live.current) {
        setOutcome(
          "The barcode reader could not start. Enter the fields by hand.",
        );
      }
    } finally {
      if (live.current) setBusy(false);
    }
  };

  return (
    <div className="keyed-row">
      <IconKey
        label={busy ? "Reading the barcode" : "Scan the licence barcode"}
        small
        // Not `disabled`: a disabled key drops focus to the page mid-read.
        aria-disabled={busy || undefined}
        aria-busy={busy || undefined}
        onClick={() => {
          if (!busy) inputRef.current?.click();
        }}
      >
        <IconCard size={15} />
      </IconKey>
      <input
        ref={inputRef}
        className="visually-hidden"
        tabIndex={-1}
        aria-hidden="true"
        type="file"
        accept="image/*"
        capture="environment"
        data-testid="scan-fill-picture"
        onChange={(event) => void onPicture(event)}
      />
      {/* Always present, so the sentence is announced when it changes. */}
      <span className="hint" role="status">
        {outcome}
      </span>
    </div>
  );
}
