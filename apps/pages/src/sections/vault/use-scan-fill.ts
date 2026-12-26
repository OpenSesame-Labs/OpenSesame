/**
 * Load scan-to-fill through the capability module table and turn a picture
 * into editable field rows. Recognition stays in the `vault.scan-fill`
 * runtime; this file asks that runtime for it when a scan starts.
 */

import { runtimeModule } from "@opensesame/app-core/lib/capabilities/descriptor.js";
import { loaderSeams } from "@opensesame/app-core/lib/capabilities/loader.js";
import {
  dismissNotice,
  setStatusNotice,
} from "@opensesame/app-core/lib/notices.js";
import {
  type RetiredAccountPassword,
  readableAccountPassword,
  replaceAccountPasswordMethod,
} from "@opensesame/app-core/lib/vault/account-single-password.js";
import { onVaultLock } from "@opensesame/app-core/lib/vault/lock-events.js";
import type {
  OcrEngine,
  ScanFillConfidence,
  ScanFillFieldCandidate,
  ScanFillPipelineOptions,
  ScanFillResult,
} from "@opensesame/app-core/lib/vault/scan-fill/index.js";
import { normalizeWebsiteUri } from "@opensesame/app-core/lib/vault/website-uri.js";
import { isString, overlapCast } from "@opensesame/os-domain";
import {
  type AccountItem,
  type CardItem,
  type CredentialItem,
  type LoginMethod,
  type PasswordMethod,
  type SecretItem,
  type VaultItem,
  cardDigits,
  definitionFor,
  manualPassword,
  newUri,
} from "@opensesame/vault-core";
import {
  type FieldValue,
  type ItemTypeDefinition,
  definitionFields,
} from "@opensesame/vault-item-types";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useCapability } from "../../bindings/capabilities.js";

export type ScanTarget = {
  fieldId?: string;
  typeId?: string;
  kind?: string;
};

export type AppliedScanField = {
  fieldId: string;
  value: FieldValue;
};

export type ScanFillPreviewRow = {
  fieldId: string;
  label: string;
  confidence: ScanFillConfidence;
} & (
  | { kind: "text"; value: string; multiline: boolean }
  | { kind: "lines"; value: string }
  | { kind: "parts"; parts: ScanFillPreviewPart[] }
);

export type ScanFillPreviewPart = {
  id: string;
  label: string;
  value: string;
};

type ScanFillApi = {
  loadOcrEngine: () => Promise<OcrEngine>;
  runScanFillPipeline: (
    file: Blob,
    options: ScanFillPipelineOptions,
  ) => Promise<ScanFillResult>;
};

type ScanPreview = {
  id: number;
  /** Item the scan finished on. Apply refuses a preview from another item. */
  itemId: string;
  rows: ScanFillPreviewRow[];
};

export type ScanFillSession = {
  busy: boolean;
  disabled: boolean;
  scan: (file: File, target?: ScanTarget) => void;
};

export type ScanFillController = {
  session: ScanFillSession;
  preview: ScanPreview | null;
  commit: (fields: readonly AppliedScanField[]) => void;
  dismiss: () => void;
};

type ScanFillRuntimeModule = {
  loadScanFillApi?: () => Promise<ScanFillApi>;
};

function partLabel(id: string): string {
  switch (id) {
    case "first":
      return "First";
    case "middle":
      return "Middle";
    case "last":
      return "Last";
    case "street1":
      return "Street";
    case "street2":
      return "Street 2";
    case "city":
      return "City";
    case "state":
      return "State";
    case "postalCode":
      return "Postal code";
    default:
      return humanize(id);
  }
}

const SCAN_FILL_RUNTIME = runtimeModule("vault.scan-fill");

function humanize(fieldId: string): string {
  const spaced = fieldId
    .replace(/[_-]+/g, " ")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .trim();
  if (spaced === "") return fieldId;
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

function labelsFor(
  definition: ItemTypeDefinition | undefined,
): Map<string, string> {
  const labels = new Map<string, string>();
  if (!definition) return labels;
  for (const field of definitionFields(definition)) {
    labels.set(field.id, field.label);
  }
  return labels;
}

/** Rows the preview sheet can edit, keeping each value's shape. */
export function previewRows(
  candidates: readonly ScanFillFieldCandidate[],
  labels: ReadonlyMap<string, string>,
): ScanFillPreviewRow[] {
  return candidates.map((candidate) => {
    const label = labels.get(candidate.fieldId) ?? humanize(candidate.fieldId);
    const { fieldId, confidence, value } = candidate;
    if (isString(value)) {
      return {
        fieldId,
        label,
        confidence,
        kind: "text",
        value,
        multiline: value.includes("\n") || fieldId === "notes",
      };
    }
    if (Array.isArray(value)) {
      return {
        fieldId,
        label,
        confidence,
        kind: "lines",
        value: value.filter(isString).join("\n"),
      };
    }
    return {
      fieldId,
      label,
      confidence,
      kind: "parts",
      parts: Object.entries(value).map(([id, part]) => ({
        id,
        label: partLabel(id),
        value: part,
      })),
    };
  });
}

/** The draft values Apply commits, in the shape each row started with. */
export function rowsToApplied(
  rows: readonly ScanFillPreviewRow[],
): AppliedScanField[] {
  return rows.map((row) => {
    if (row.kind === "lines") {
      return {
        fieldId: row.fieldId,
        value: row.value === "" ? [] : row.value.split("\n"),
      };
    }
    if (row.kind === "parts") {
      const value: Record<string, string> = {};
      for (const part of row.parts) value[part.id] = part.value;
      return { fieldId: row.fieldId, value };
    }
    return { fieldId: row.fieldId, value: row.value };
  });
}

function digits(value: string, max: number): string {
  return value.replace(/\D/g, "").slice(0, max);
}

function applyCard(
  item: CardItem,
  fieldId: string,
  value: FieldValue,
): CardItem | null {
  if (!isString(value)) return null;
  switch (fieldId) {
    case "cardholder":
      return { ...item, cardholder: value };
    case "brand":
      return { ...item, brand: value };
    case "number": {
      const number = cardDigits(value);
      return number === "" ? item : { ...item, number };
    }
    case "expMonth": {
      const expMonth = digits(value, 2);
      return expMonth === "" ? item : { ...item, expMonth };
    }
    case "expYear": {
      const expYear = digits(value, 4);
      return expYear === "" ? item : { ...item, expYear };
    }
    case "code": {
      const code = digits(value, 4);
      return code === "" ? item : { ...item, code };
    }
    default:
      return null;
  }
}

function scanValuePresent(value: FieldValue): boolean {
  if (isString(value)) return value.trim() !== "";
  if (Array.isArray(value)) return value.some((entry) => entry.trim() !== "");
  return Object.values(value).some((entry) => entry.trim() !== "");
}

function websiteList(value: FieldValue): string[] | null {
  if (isString(value)) {
    return value
      .split(/\r?\n/u)
      .map((entry) => entry.trim())
      .filter((entry) => entry !== "");
  }
  if (Array.isArray(value)) {
    return value.map((entry) => entry.trim()).filter((entry) => entry !== "");
  }
  return null;
}

/**
 * Readable passwords a scan is about to drop. Save archives them. The map is
 * plaintext, so lock clears it and a finished history write drops the id.
 */
const scanRetiredByItem = new Map<string, RetiredAccountPassword[]>();

onVaultLock(() => {
  scanRetiredByItem.clear();
});

export function scanRetiredPasswords(
  itemId: string | undefined,
): readonly RetiredAccountPassword[] | undefined {
  if (itemId === undefined) return undefined;
  const rows = scanRetiredByItem.get(itemId);
  return rows && rows.length > 0 ? rows : undefined;
}

export function clearScanRetiredPasswords(itemId: string | undefined): void {
  if (itemId !== undefined) scanRetiredByItem.delete(itemId);
}

function rememberScanRetired(
  itemId: string,
  entries: readonly RetiredAccountPassword[],
): void {
  if (entries.length === 0) return;
  const merged = [...(scanRetiredByItem.get(itemId) ?? [])];
  for (const entry of entries) {
    if (
      merged.some(
        (row) =>
          row.methodId === entry.methodId && row.password === entry.password,
      )
    ) {
      continue;
    }
    merged.push(entry);
  }
  scanRetiredByItem.set(itemId, merged);
}

/** Secrets `replaceAccountPasswordMethod` removes when the scan writes `next`. */
function retireReplacedPasswords(item: AccountItem, next: string): void {
  const retired: RetiredAccountPassword[] = [];
  for (const method of item.methods) {
    if (method.type !== "password") continue;
    const password = readableAccountPassword(method);
    if (password === null || password === "" || password === next) continue;
    retired.push({ methodId: method.id, password });
  }
  rememberScanRetired(item.id, retired);
}

function scannedPassword(
  method: PasswordMethod,
  value: string,
): PasswordMethod | null {
  // A scan must not destroy a password it cannot read back: a sealed method,
  // a legacy Sphinx one, or a slot a pepper of the person's own completes.
  // An empty slot holds nothing to protect; the scan writes it.
  if (method.sealed || method.generator.id === "sphinx") return null;
  if (method.pepper && method.secret.trim() !== "") return null;
  // A fresh manual method. Spreading the previous method would keep a derived
  // root, counter, and rules on top of the scanned password.
  return {
    id: method.id,
    type: "password",
    generator: { id: "manual" },
    pepper: false,
    secret: value,
    changedAt: new Date().toISOString(),
  };
}

function applyAccountField(
  item: AccountItem,
  fieldId: string,
  value: FieldValue,
): AccountItem | null {
  if (fieldId === "username" && isString(value)) {
    return { ...item, username: value };
  }
  if (fieldId === "password" && isString(value)) {
    // An empty scan must not wipe a password. Same as a card code with no digits.
    if (value.trim() === "") return item;
    retireReplacedPasswords(item, value);
    const current = item.methods.find(
      (method): method is PasswordMethod =>
        method.type === "password" && method.id === `${item.id}:password`,
    );
    const next = current
      ? scannedPassword(current, value)
      : manualPassword(`${item.id}:password`, value, item.updatedAt);
    // Null only when the current method is sealed, legacy, or peppered:
    // the scan must not replace a password it cannot read back.
    if (next === null) return item;
    return replaceAccountPasswordMethod(item, next);
  }
  if (fieldId === "websites" || fieldId === "uris" || fieldId === "website") {
    const sites = websiteList(value);
    if (sites === null) return null;
    // A blank row must not wipe websites already on the item.
    if (sites.length === 0) return item;
    return {
      ...item,
      uris: sites.map((uri) => newUri(normalizeWebsiteUri(uri))),
    };
  }
  return null;
}

function applySecretField(
  item: SecretItem,
  fieldId: string,
  value: FieldValue,
): SecretItem | null {
  if ((fieldId === "value" || fieldId === "secret") && isString(value)) {
    if (value.trim() === "") return item;
    return { ...item, value };
  }
  return null;
}

/** Credential fields whose value is a secret. An empty scan must not clear them. */
function sensitiveCredentialField(
  method: LoginMethod,
  fieldId: string,
): boolean {
  switch (method.type) {
    case "password":
      return (
        fieldId === "password" || fieldId === "secret" || fieldId === "value"
      );
    case "api-key":
      return fieldId === "key" || fieldId === "secret" || fieldId === "value";
    case "token":
      return fieldId === "token" || fieldId === "secret" || fieldId === "value";
    case "authenticator":
      return fieldId === "secret" || fieldId === "value";
    case "oauth":
      return fieldId === "clientSecret" || fieldId === "refreshToken";
    default:
      return false;
  }
}

function applyCredentialMethod(
  method: LoginMethod,
  fieldId: string,
  value: string,
): LoginMethod | null {
  switch (method.type) {
    case "password":
      if (
        fieldId === "password" ||
        fieldId === "secret" ||
        fieldId === "value"
      ) {
        const next = scannedPassword(method, value);
        return next ?? method;
      }
      return null;
    case "api-key":
      if (fieldId === "key" || fieldId === "secret" || fieldId === "value") {
        return { ...method, key: value };
      }
      return null;
    case "token":
      if (fieldId === "token" || fieldId === "secret" || fieldId === "value") {
        return { ...method, token: value };
      }
      return null;
    case "authenticator":
      if (fieldId === "secret" || fieldId === "value") {
        return { ...method, secret: value };
      }
      return null;
    case "oauth":
      if (fieldId === "clientId") return { ...method, clientId: value };
      if (fieldId === "clientSecret") return { ...method, clientSecret: value };
      if (fieldId === "tokenUrl") return { ...method, tokenUrl: value };
      if (fieldId === "scopes") return { ...method, scopes: value };
      if (fieldId === "refreshToken") return { ...method, refreshToken: value };
      return null;
    default:
      return null;
  }
}

function applyCredentialField(
  item: CredentialItem,
  fieldId: string,
  value: FieldValue,
): CredentialItem | null {
  if (!isString(value)) return null;
  if (sensitiveCredentialField(item.method, fieldId) && value.trim() === "") {
    return item;
  }
  const method = applyCredentialMethod(item.method, fieldId, value);
  if (!method) return null;
  return { ...item, method };
}

function applyCustomField(
  item: VaultItem,
  fieldId: string,
  value: FieldValue,
): VaultItem | null {
  if (!isString(value)) return null;
  // An empty scan must not clear a custom secret.
  if (value.trim() === "") return item;
  const index = item.fields.findIndex(
    (field) => field.id === fieldId || field.name === fieldId,
  );
  if (index < 0) return null;
  const current = item.fields[index];
  if (!current) return null;
  const fields = item.fields.slice();
  fields[index] = { ...current, value };
  return { ...item, fields };
}

function withNotes(item: VaultItem, notes: string): VaultItem {
  if (item.kind === "typed") {
    return { ...item, notes, values: { ...item.values, notes } };
  }
  const next: VaultItem = { ...item, notes };
  return next;
}

const SURNAME_PARTICLES = new Set([
  "da",
  "das",
  "de",
  "del",
  "della",
  "dei",
  "der",
  "di",
  "do",
  "dos",
  "du",
  "el",
  "la",
  "las",
  "le",
  "los",
  "mac",
  "mc",
  "st",
  "saint",
  "van",
  "von",
  "bin",
  "al",
  "ter",
  "ten",
  "af",
  "av",
]);

function isSurnameParticle(token: string): boolean {
  return SURNAME_PARTICLES.has(token.toLowerCase().replace(/\./gu, ""));
}

/**
 * A passport name arrives as one line, given name then surname. The passport
 * and licence packs store that line as a person-name record, so Apply splits
 * it before write. Particles stay with the surname (`DE LA CRUZ`).
 */
export function shapeScanFields(
  definition: ItemTypeDefinition | undefined,
  fields: readonly AppliedScanField[],
): AppliedScanField[] {
  const types = new Map(
    definition
      ? definitionFields(definition).map((field) => [field.id, field.type])
      : [],
  );
  return fields.map((field) => {
    if (types.get(field.fieldId) !== "person-name" || !isString(field.value)) {
      return field;
    }
    const parts = field.value.trim().split(/\s+/u).filter(Boolean);
    const first = parts[0];
    if (!first) return field;
    let surnameStart = Math.max(parts.length - 1, 0);
    while (
      surnameStart > 1 &&
      isSurnameParticle(parts[surnameStart - 1] ?? "")
    ) {
      surnameStart -= 1;
    }
    const last =
      parts.length > 1 ? parts.slice(surnameStart).join(" ") : undefined;
    const middle = parts.slice(1, surnameStart).join(" ");
    const value: Record<string, string> = { first };
    if (middle !== "") value.middle = middle;
    if (last !== undefined) value.last = last;
    return { fieldId: field.fieldId, value };
  });
}

/** Write scanned fields onto a draft. Fields the scan omitted stay put. */
export function applyScanFill(
  item: VaultItem,
  fields: readonly AppliedScanField[],
): VaultItem {
  const shaped = shapeScanFields(definitionFor(item), fields);
  let next = item;
  const skipped: string[] = [];
  for (const field of shaped) {
    const placed = applyField(next, field.fieldId, field.value);
    if (placed === null) {
      if (scanValuePresent(field.value)) skipped.push(field.fieldId);
      continue;
    }
    next = placed;
  }
  if (skipped.length > 0) {
    report(next.id, `Could not place ${skipped.join(", ")}.`);
  } else {
    dismissNotice(noticeId(next.id));
  }
  return next;
}

/** The updated item, or null when this field has nowhere to go. */
function applyField(
  item: VaultItem,
  fieldId: string,
  value: FieldValue,
): VaultItem | null {
  if (fieldId === "name" && isString(value) && value.trim() !== "") {
    if (item.kind === "typed") {
      return {
        ...item,
        name: value,
        values: { ...item.values, [fieldId]: value },
      };
    }
    return { ...item, name: value };
  }
  if (fieldId === "notes" && isString(value)) {
    if (value.trim() === "") return item;
    return withNotes(item, value);
  }
  if (item.kind === "typed") {
    if (!scanValuePresent(value)) return item;
    return { ...item, values: { ...item.values, [fieldId]: value } };
  }
  if (item.kind === "passkey" && fieldId === "username" && isString(value)) {
    return { ...item, username: value };
  }
  if (item.kind === "account") {
    const account = applyAccountField(item, fieldId, value);
    if (account) return account;
  }
  if (item.kind === "secret") {
    const secret = applySecretField(item, fieldId, value);
    if (secret) return secret;
  }
  if (item.kind === "credential") {
    const credential = applyCredentialField(item, fieldId, value);
    if (credential) return credential;
  }
  if (item.kind === "card") {
    const card = applyCard(item, fieldId, value);
    if (card) return card;
  }
  return applyCustomField(item, fieldId, value);
}

function noticeId(itemId: string): string {
  return `vault:scan-fill:${itemId}`;
}

function cameraDenied(error: Error): boolean {
  if (
    error.name === "NotAllowedError" ||
    error.name === "SecurityError" ||
    error.name === "PermissionDeniedError"
  ) {
    return true;
  }
  return /\bpermission\b|\bdenied\b|not allowed/i.test(error.message);
}

function noticeBody(error: Error): string {
  if (cameraDenied(error)) return "Camera access was denied.";
  const message = error.message.trim();
  if (message !== "" && message.length <= 120 && !message.includes("\n")) {
    return message.endsWith(".") ? message : `${message}.`;
  }
  return "The scan did not finish.";
}

function report(itemId: string, body: string): void {
  setStatusNotice({
    id: noticeId(itemId),
    tone: "err",
    title: "Scan",
    body,
    transient: true,
  });
}

async function loadInstalledScanFill(): Promise<ScanFillApi> {
  const table = await loaderSeams.moduleTable();
  const load = table[SCAN_FILL_RUNTIME];
  if (!load) throw new Error("Scan to fill is not installed.");
  const namespace: ScanFillRuntimeModule = overlapCast(await load());
  if (!namespace.loadScanFillApi) {
    throw new Error("Scan to fill is not installed.");
  }
  return namespace.loadScanFillApi();
}

/**
 * Tests replace these. `useEnabled` stays a hook so a screen can call it
 * during render; `loadApi` runs only when a scan starts.
 */
export const scanFillSeams = {
  // The plan is what approves this. The OpenFeature flag is not installed
  // on boot, so reading it would leave the control hidden.
  useEnabled: (): boolean =>
    useCapability("vault.scan-fill")?.approved === true,
  loadApi: (): Promise<ScanFillApi> => loadInstalledScanFill(),
};

export function useScanFillEnabled(): boolean {
  return scanFillSeams.useEnabled();
}

export function useScanFill({
  typeId,
  kind,
  itemId,
  definition,
  onApply,
  disabled = false,
}: {
  typeId: string;
  kind: string;
  itemId: string;
  definition?: ItemTypeDefinition;
  onApply: (fields: readonly AppliedScanField[]) => void;
  disabled?: boolean;
}): ScanFillController {
  const typeIdRef = useRef(typeId);
  const kindRef = useRef(kind);
  const itemIdRef = useRef(itemId);
  const labelsRef = useRef(labelsFor(definition));
  const definitionRef = useRef(definition);
  const onApplyRef = useRef(onApply);
  const disabledRef = useRef(disabled);
  typeIdRef.current = typeId;
  kindRef.current = kind;
  itemIdRef.current = itemId;
  labelsRef.current = labelsFor(definition);
  definitionRef.current = definition;
  onApplyRef.current = onApply;
  disabledRef.current = disabled;

  const runId = useRef(0);
  const engineRef = useRef<OcrEngine | null>(null);
  const busyRef = useRef(false);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<ScanPreview | null>(null);
  const previewRef = useRef<ScanPreview | null>(null);
  // Drop the previous item's preview during render. A passive effect runs
  // after paint, and a scan that resolves in that gap would land on the next
  // item. React restarts this render when the item id changes.
  const [previewItemId, setPreviewItemId] = useState(itemId);
  if (previewItemId !== itemId) {
    setPreviewItemId(itemId);
    runId.current += 1;
    busyRef.current = false;
    setBusy(false);
    setPreview(null);
  }
  const visiblePreview = preview?.itemId === itemId ? preview : null;
  previewRef.current = visiblePreview;

  useEffect(
    () => () => {
      runId.current += 1;
    },
    [],
  );

  // Notice cleanup, and a second bump so a stale run cannot land after paint.
  // Terminate the in-flight engine now. Waiting for its finally lets the next
  // item start a second recognizer, and two terminate calls race.
  useEffect(() => {
    runId.current += 1;
    busyRef.current = false;
    setBusy(false);
    setPreview(null);
    const previous = engineRef.current;
    engineRef.current = null;
    void previous?.terminate().catch(() => {});
    return () => {
      runId.current += 1;
      const leaving = engineRef.current;
      engineRef.current = null;
      void leaving?.terminate().catch(() => {});
      dismissNotice(noticeId(itemId));
    };
  }, [itemId]);

  const scan = useCallback((file: File, target?: ScanTarget) => {
    const capturedTypeId = typeIdRef.current;
    const capturedKind = kindRef.current;
    const capturedItemId = itemIdRef.current;
    const capturedLabels = labelsRef.current;
    if (disabledRef.current || busyRef.current) return;
    if (file.type !== "" && !file.type.startsWith("image/")) {
      report(capturedItemId, "Choose an image.");
      return;
    }
    const id = ++runId.current;
    busyRef.current = true;
    setBusy(true);
    void (async () => {
      let engine: OcrEngine | undefined;
      try {
        const api = await scanFillSeams.loadApi();
        if (id !== runId.current) return;
        engine = await api.loadOcrEngine();
        if (id !== runId.current || capturedItemId !== itemIdRef.current) {
          await engine.terminate();
          engine = undefined;
          return;
        }
        engineRef.current = engine;
        const result = await api.runScanFillPipeline(file, {
          engine,
          typeId: target?.typeId ?? capturedTypeId,
          kind: target?.kind ?? capturedKind,
          fieldId: target?.fieldId,
        });
        if (id !== runId.current) return;
        if (result.candidates.length === 0) {
          report(capturedItemId, "No text found.");
          return;
        }
        if (capturedItemId !== itemIdRef.current) return;
        dismissNotice(noticeId(capturedItemId));
        setPreview((current) => ({
          id: (current?.id ?? 0) + 1,
          itemId: capturedItemId,
          rows: previewRows(result.candidates, capturedLabels),
        }));
      } catch (caught) {
        if (id !== runId.current) return;
        const error =
          caught instanceof Error
            ? caught
            : new Error("The scan did not finish.");
        report(capturedItemId, noticeBody(error));
      } finally {
        try {
          // A newer item already took this engine and terminated it. Do not
          // terminate whatever engine that item has started since.
          if (engine && engineRef.current === engine) {
            engineRef.current = null;
            await engine.terminate();
          }
        } catch {
          // Stopping the recognizer revokes its blob URLs. A second failure
          // still leaves the scan finished.
        }
        if (id === runId.current) {
          busyRef.current = false;
          setBusy(false);
        }
      }
    })();
  }, []);

  const commit = useCallback((fields: readonly AppliedScanField[]) => {
    const current = previewRef.current;
    if (current === null || current.itemId !== itemIdRef.current) {
      setPreview(null);
      return;
    }
    onApplyRef.current(shapeScanFields(definitionRef.current, fields));
    setPreview(null);
  }, []);
  const dismiss = useCallback(() => setPreview(null), []);
  const session = useMemo<ScanFillSession>(
    () => ({ busy, disabled, scan }),
    [busy, disabled, scan],
  );

  return { session, preview: visiblePreview, commit, dismiss };
}
