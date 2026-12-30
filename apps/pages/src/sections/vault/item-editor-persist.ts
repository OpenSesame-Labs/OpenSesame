/**
 * The editor's save, shared by the submit key and a reload that has to land
 * before the person finishes. A draft that fails validation is not written.
 */

import {
  acknowledgeCertificateDelivery,
  issueCertificate,
} from "@opensesame/app-core/lib/certs.js";
import { contributionsSnapshot } from "@opensesame/app-core/lib/contributions.js";
import { typedItemFormatIssues } from "@opensesame/app-core/lib/vault/field-formatters/index.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import {
  hasWebsiteRule,
  validateWebsitePatterns,
} from "@opensesame/app-core/lib/vault/website-pattern.js";
import { isString } from "@opensesame/os-domain";
import {
  type Folder,
  type LoginUri,
  type VaultItem,
  definitionFor,
  newUri,
} from "@opensesame/vault-core";
import {
  definitionFields,
  missingRequired,
} from "@opensesame/vault-item-types";
import {
  type ItemWriter,
  saveWithCredentials,
  settleForSave,
  settleMethods,
} from "./account-secrets.js";
import { itemFieldError } from "./editor-guidance.js";

export type EditorPersistResult =
  | { ok: true; id: string; folderId: string | null; passwordUpdated?: true }
  | { ok: false; message: string };

type Located = {
  name: string;
  folderId: string | null;
  folder?: Folder;
};

export type EditorPersistInput = {
  draft: VaultItem;
  existing: VaultItem | undefined;
  items: readonly VaultItem[];
  writer: ItemWriter;
  locate: () => Located;
  pendingDeliveryId: string | undefined;
  issuanceKey: string;
  rememberIssued: (next: VaultItem, deliveryId: string | undefined) => void;
  clearDelivery: () => void;
};

function hostError(
  draft: Extract<VaultItem, { kind: "typed" }>,
  definition: NonNullable<ReturnType<typeof definitionFor>>,
) {
  for (const field of definitionFields(definition)) {
    if (field.type !== "host-port") continue;
    const value = draft.values[field.id];
    if (!value || isString(value) || Array.isArray(value)) continue;
    const port = value.port?.trim();
    if (!port) continue;
    if (!value.host?.trim()) return `Enter a host for ${field.label}.`;
    if (!/^\d{1,5}$/.test(port) || Number(port) < 1 || Number(port) > 65535)
      return "Enter a port from 1 to 65535.";
  }
  return null;
}
function websitesChanged(uris: LoginUri[], existing: VaultItem | undefined) {
  return existing?.kind !== "account" || uris !== existing.uris;
}

/** What the editor says before it tries to seal. Null when the draft can be saved. */
function nameError(draft: VaultItem): string | null {
  // Only issuance supplies a missing name from the common name.
  if (
    !draft.name.trim() &&
    (draft.kind !== "certificate" || draft.certificatePem)
  ) {
    return "Give this item a name so you can find it again.";
  }
  if (
    draft.kind === "certificate" &&
    !draft.certificatePem &&
    !draft.commonName.trim()
  ) {
    return "Enter the certificate's common name before issuing it.";
  }
  return null;
}
export function editorDraftError(draft: VaultItem): string | null {
  const error = nameError(draft) ?? itemFieldError(draft);
  if (error) return error;
  if (draft.kind === "typed") {
    const definition = definitionFor(draft);
    if (definition !== undefined) {
      const missing = missingRequired(definition, draft.values);
      if (missing.length > 0) {
        return `Fill in ${missing.map((field) => field.label).join(", ")} before saving.`;
      }
      const invalid = hostError(draft, definition);
      if (invalid) return invalid;
      const problem = contributionsSnapshot("item-kind")
        .find((entry) => entry.kind === definition.metadata.id)
        ?.typed?.problem(draft.name, draft.values);
      if (problem) return problem;
      // Checksums and shapes. Empty and unfinished values stay saveable.
      const formatIssue = typedItemFormatIssues(definition, draft.values);
      if (formatIssue) return formatIssue.message;
    }
  }
  return null;
}

/** The commit's verb: what pressing it does now, for this draft. */
export function editorSaveVerb(
  draft: VaultItem,
  mode: "new" | "edit",
  saving: boolean,
): string {
  const issuing = draft.kind === "certificate" && !draft.certificatePem;
  if (saving) return issuing ? "Issuing…" : "Sealing…";
  if (!issuing) return "Save item";
  return mode === "new" ? "Create certificate" : "Issue now";
}

function splitList(value: string): string[] {
  return value
    .split(/[,\s]+/)
    .map((name) => name.trim())
    .filter(Boolean);
}

function normalizedWebsites(uris: LoginUri[]) {
  const sites = uris.filter(hasWebsiteRule);
  return sites.length
    ? sites.map((site) => ({
        ...site,
        uri: site.match === "never" ? site.uri.trim() || "*" : site.uri.trim(),
      }))
    : [newUri("*", "wildcard")];
}

type PreparedEditorDraft = {
  next: VaultItem;
  deliveryId: string | undefined;
};

/**
 * Validate, issue, and settle before the vault write. A certificate that
 * fails to seal stays in memory so the retry does not mint another one.
 */
async function prepareEditorDraft(
  located: VaultItem,
  input: EditorPersistInput,
): Promise<PreparedEditorDraft> {
  let next = located;
  let deliveryId = input.pendingDeliveryId;
  // The editor replaces the URI array on a website edit. Leave untouched
  // legacy rows intact: an absent site already matches all domains.
  if (next.kind === "account" && websitesChanged(next.uris, input.existing)) {
    next = { ...next, uris: normalizedWebsites(next.uris) };
    await validateWebsitePatterns(next.uris);
  }
  if (next.kind === "certificate" && !next.certificatePem) {
    const issued = await issueCertificate({
      commonName: next.commonName.trim(),
      dnsNames: splitList(next.dnsNames),
      ipAddrs: splitList(next.ipAddrs),
      ttlHours: Number(next.ttlHours) || 24,
      idempotencyKey: input.issuanceKey,
    });
    deliveryId = issued.deliveryId;
    next = {
      ...next,
      name: next.name.trim() || issued.commonName,
      commonName: issued.commonName,
      dnsNames: issued.dnsNames.join(", "),
      certificatePem: issued.certificate,
      privateKeyPem: issued.privateKey,
      caPem: issued.caCertificate,
      serial: issued.serial,
      notAfter: issued.notAfter,
    };
    input.rememberIssued(next, deliveryId);
  }
  if (next.kind === "account") {
    next = settleForSave(
      next,
      input.existing?.kind === "account" ? input.existing : undefined,
    );
  }
  if (next.kind === "credential") {
    const [method = next.method] = settleMethods(
      [next.method],
      input.existing?.kind === "credential" ? [input.existing.method] : [],
    );
    next = { ...next, method };
  }
  return { next, deliveryId };
}

/** Which vault is open. Issuing can outlast it: a lock does not wait for a server. */
function openVault(): string {
  const { status, tomb, header } = vaultStore.getSnapshot();
  return JSON.stringify([status, tomb, header?.createdAt]);
}

/** Seal `draft`. The caller navigates; this only writes. */
export async function persistEditorDraft(
  input: EditorPersistInput,
): Promise<EditorPersistResult> {
  const rejected = editorDraftError(input.draft);
  if (rejected) return { ok: false, message: rejected };
  try {
    const vault = openVault();
    const location = input.locate();
    const prepared = await prepareEditorDraft(
      { ...input.draft, name: location.name, folderId: location.folderId },
      input,
    );
    // Nothing is awaited between this and the write, which goes to whatever
    // vault is open when it is asked for.
    if (openVault() !== vault) {
      throw new Error("The vault was locked before this could be saved.");
    }
    await saveWithCredentials(
      input.writer,
      input.items,
      prepared.next,
      location.folder,
    );
    if (prepared.deliveryId) {
      await acknowledgeCertificateDelivery(prepared.deliveryId);
      input.clearDelivery();
    }
    const saved = {
      ok: true,
      id: prepared.next.id,
      folderId: prepared.next.folderId,
    } as const;
    // settleForSave already compared each password. Reuse its change stamp,
    // without producing a password again or passing values to navigation.
    const before = input.existing;
    if (
      before?.kind === "account" &&
      prepared.next.kind === "account" &&
      prepared.next.methods.some(
        (method) =>
          method.type === "password" &&
          before.methods.some(
            (previous) =>
              previous.type === "password" &&
              previous.id === method.id &&
              previous.changedAt !== method.changedAt,
          ),
      )
    )
      return { ...saved, passwordUpdated: true };
    return saved;
  } catch (caught) {
    return {
      ok: false,
      message:
        caught instanceof Error ? caught.message : "Could not save this item.",
    };
  }
}
