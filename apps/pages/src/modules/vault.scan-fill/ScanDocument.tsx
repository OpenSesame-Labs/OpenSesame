/**
 * Scan to fill on a new item: the person picks or takes a photo, and the
 * fields it holds fill the draft. A driving licence is read from the PDF417
 * barcode on its back; a passport or an identity card from the
 * machine-readable zone (the lines of letters and `<` at the bottom); a
 * payment card or bank details from the printed text.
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

/** Field values from a travel document's machine-readable zone. */
async function readZone(
  picture: Blob,
  type: "passport" | "identity-document",
): Promise<FieldValues | null> {
  const { readMrz } = await import(
    "@opensesame/app-core/lib/vault/scan-fill/mrz.js"
  );
  return readMrz(picture, type);
}

/** Field values from a card's front or a bank document's printed text. */
async function readText(
  picture: Blob,
  type: "card" | "bank-account",
): Promise<FieldValues | null> {
  const { readTextFields } = await import(
    "@opensesame/app-core/lib/vault/scan-fill/text-fields.js"
  );
  return readTextFields(picture, type);
}

type Scan = Readonly<{
  label: string;
  busy: string;
  source: string;
  missed: string;
  failed: string;
  read: (picture: Blob) => Promise<FieldValues | null>;
}>;

const ZONE_FAILED =
  "The text reader could not start. Enter the fields by hand.";

/** What each scannable type reads, and what the key and its hint say. */
export const SCANS: ReadonlyMap<string, Scan> = new Map([
  [
    SCANNED_TYPE,
    {
      label: "Scan the licence barcode",
      busy: "Reading the barcode",
      source: "the barcode",
      missed:
        "No licence barcode found. Try a closer, sharper photo of the back of the card.",
      failed: "The barcode reader could not start. Enter the fields by hand.",
      read: (picture) => scanSeams.licence(picture),
    },
  ],
  [
    "passport",
    {
      label: "Scan the passport photo page",
      busy: "Reading the photo page",
      source: "the photo page",
      missed:
        "No machine-readable lines found. Photograph the whole photo page, flat and sharp, with the two lines of letters and <<< at the bottom.",
      failed: ZONE_FAILED,
      read: (picture) => scanSeams.zone(picture, "passport"),
    },
  ],
  [
    "identity-document",
    {
      label: "Scan the back of the ID card",
      busy: "Reading the card",
      source: "the card",
      missed:
        "No machine-readable lines found. Photograph the side with three lines of letters and <<<, flat and sharp.",
      failed: ZONE_FAILED,
      read: (picture) => scanSeams.zone(picture, "identity-document"),
    },
  ],
  [
    "card",
    {
      label: "Scan the front of the card",
      busy: "Reading the card",
      source: "the card",
      missed:
        "No card number found. Photograph the front of the card, flat and sharp, with the whole number in view.",
      failed: ZONE_FAILED,
      read: (picture) => scanSeams.text(picture, "card"),
    },
  ],
  [
    "bank-account",
    {
      label: "Scan a statement or cheque",
      busy: "Reading the picture",
      source: "the picture",
      missed:
        "No account details found. Photograph the part of the statement or cheque with the IBAN, routing or account number.",
      failed: ZONE_FAILED,
      read: (picture) => scanSeams.text(picture, "bank-account"),
    },
  ],
]);

/** Tests replace these; the editor reads through them. */
export const scanSeams = {
  licence: readLicenceBarcode,
  zone: readZone,
  text: readText,
};

function filledText(count: number, source: string): string {
  const fields = count === 1 ? "1 field" : `${count} fields`;
  return `Filled ${fields} from ${source}. Check them before you save.`;
}

export function ScanDocument({ typeId, onFill }: DraftAssistProps) {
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
  const scan = SCANS.get(typeId);
  if (!scan || !onFill) return null;

  const onPicture = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const picture = input.files?.[0];
    // Cleared so the same photo can be picked again after a retake.
    input.value = "";
    if (!picture) return;
    setBusy(true);
    setOutcome("");
    try {
      const values = await scan.read(picture);
      if (!live.current) return;
      if (values) {
        onFill(values);
        setOutcome(filledText(Object.keys(values).length, scan.source));
      } else {
        setOutcome(scan.missed);
      }
    } catch {
      if (live.current) setOutcome(scan.failed);
    } finally {
      if (live.current) setBusy(false);
    }
  };

  return (
    <div className="keyed-row">
      <IconKey
        label={busy ? scan.busy : scan.label}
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
