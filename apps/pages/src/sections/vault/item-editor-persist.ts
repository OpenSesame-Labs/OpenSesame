/**
 * The editor's save, shared by the submit key and a reload that has to land
 * before the person finishes. A draft that fails validation is not written.
 */

import {
  acknowledgeCertificateDelivery,
  issueCertificate,
} from "@opensesame/app-core/lib/certs.js";
import {
  type RetiredAccountPassword,
  primaryPasswordMethod,
} from "@opensesame/app-core/lib/vault/account-single-password.js";
import {
  ENVIRONMENT_ITEM_TYPE,
  renderEnvironmentSchemaItem,
} from "@opensesame/app-core/lib/vault/environment-item.js";
import { typedItemFormatIssues } from "@opensesame/app-core/lib/vault/field-formatters/validate-item.js";
import { retireAccountPasswords } from "@opensesame/app-core/lib/vault/password-history.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import { validateWebsitePatterns } from "@opensesame/app-core/lib/vault/website-pattern.js";
import { normalizeWebsiteUri } from "@opensesame/app-core/lib/vault/website-uri.js";
import { isString } from "@opensesame/os-domain";
import {
  type AccountItem,
  type Folder,
  type LoginUri,
  type VaultItem,
  definitionFor,
  passwordMethod,
  resolveAccountSaveName,
  resolveSaveName,
} from "@opensesame/vault-core";
import { missingRequired } from "@opensesame/vault-item-types";
import {
  type ItemWriter,
  saveWithCredentials,
  settleForSave,
  settleMethods,
} from "./account-secrets.js";

export type EditorPersistResult =
  | { ok: true; id: string; folderId: string | null }
  | { ok: false; message: string };

/**
 * Where save puts the caret. `name`, `username`, and `password` are the
 * built-in controls. Anything else is the id of the field that failed
 * (a typed field, `cert-cn`, or an environment schema control).
 */
export type EditorSaveFocus = string;

export type EditorSaveIssue = { message: string; focus?: EditorSaveFocus };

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
  /** The title was typed. A stock or derived name does not count. */
  accountNameExplicit?: boolean;
  pendingDeliveryId: string | undefined;
  issuanceKey: string;
  rememberIssued: (next: VaultItem, deliveryId: string | undefined) => void;
  clearDelivery: () => void;
};

function accountPasswordEmpty(account: AccountItem): boolean {
  // The row on screen. A missing canonical id still shows the legacy
  // password, the same choice as AccountMethods and AccountDetail.
  const method = primaryPasswordMethod(account) ?? passwordMethod(account);
  // An account may hold no password row. Only a visible row can be empty.
  if (!method) return false;
  // Legacy pepper seals and Sphinx keep the password outside `secret`
  // (`produce.ts`). An empty secret there is not a blank password field.
  if (method.sealed || method.generator.id === "sphinx") return false;
  return method.secret.trim() === "";
}

/**
 * Wildcard and regex rows are patterns, not addresses. Normalizing them would
 * turn `*` into `https://*` and break a pattern the person wrote on purpose.
 */
function websitesForSave(uris: readonly LoginUri[]): LoginUri[] {
  return uris.map((entry) =>
    entry.match === "wildcard" || entry.match === "regex"
      ? entry
      : { ...entry, uri: normalizeWebsiteUri(entry.uri) },
  );
}

/** What blocks save before sealing. Null when the draft can be saved. */
export function editorSaveIssue(
  draft: VaultItem,
  input: { accountNameExplicit?: boolean; typedName?: string },
): EditorSaveIssue | null {
  const explicit = input.accountNameExplicit ?? false;
  const typedName = input.typedName ?? draft.name;
  if (draft.kind === "account") {
    const resolved = resolveAccountSaveName(draft, explicit, typedName);
    if (!resolved) {
      return {
        message: "Enter a username or give this account a name.",
        focus: "username",
      };
    }
    if (accountPasswordEmpty(draft)) {
      return {
        message: "Enter a password or tap generate to make one.",
        focus: "password",
      };
    }
    return null;
  }
  if (
    draft.kind === "certificate" &&
    !draft.certificatePem &&
    !draft.commonName.trim()
  ) {
    return {
      message: "Enter the certificate's common name before issuing it.",
      focus: "cert-cn",
    };
  }
  const trimmed = typedName.trim();
  if (!trimmed && draft.kind !== "certificate") {
    const derived = resolveSaveName(draft, false, "");
    if (!derived) {
      return {
        message: "Give this item a name so you can find it again.",
        focus: "name",
      };
    }
  }
  if (draft.kind === "typed") {
    const definition = definitionFor(draft);
    if (definition !== undefined) {
      const missing = missingRequired(definition, draft.values);
      if (missing.length > 0) {
        return {
          message: `Fill in ${missing.map((field) => field.label).join(", ")} before saving.`,
          focus: missing[0]?.id ?? "name",
        };
      }
      if (definition.metadata.id === ENVIRONMENT_ITEM_TYPE) {
        const text = (id: string) => {
          const value = draft.values[id];
          return isString(value) ? value : "";
        };
        const rendered = renderEnvironmentSchemaItem(draft.name, {
          environment: text("environment"),
          schema: text("schema"),
          aliases: text("aliases"),
        });
        const problem = rendered.problems[0];
        if (problem) {
          return { message: problem.message, focus: problem.field };
        }
      }
      // Checksums and shapes. Empty and unfinished values stay saveable.
      const formatIssue = typedItemFormatIssues(definition, draft.values);
      if (formatIssue) {
        return {
          message: formatIssue.message,
          focus: formatIssue.fieldId,
        };
      }
    }
  }
  return null;
}

/**
 * @deprecated Use `editorSaveIssue` for focus-aware validation.
 *
 * Forwards `accountNameExplicit` and `typedName` the way save does. Omitted,
 * both stay at `editorSaveIssue`'s defaults. A null result means the draft
 * can be saved; it does not mean `draft.name` is the name that will be sealed.
 */
export function editorDraftError(
  draft: VaultItem,
  input: { accountNameExplicit?: boolean; typedName?: string } = {},
): string | null {
  return editorSaveIssue(draft, input)?.message ?? null;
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

type PendingRetirement = {
  tomb: string;
  passwords: RetiredAccountPassword[];
  /** Account before collapse. Written back if history does not land. */
  restore: VaultItem;
};

type PreparedEditorDraft = {
  next: VaultItem;
  deliveryId: string | undefined;
  /** Plaintext removed from `next`, recorded only after the vault write commits. */
  retirement?: PendingRetirement;
};

/** Where retired passwords can be recorded. A locked vault has no such place. */
function retirementTomb(): string | undefined {
  const snapshot = vaultStore.getSnapshot();
  if (snapshot.status !== "unlocked") return undefined;
  const tomb = snapshot.tomb.trim();
  return tomb.length > 0 ? tomb : undefined;
}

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
  let retirement: PendingRetirement | undefined;
  if (next.kind === "account") {
    next = { ...next, uris: websitesForSave(next.uris) };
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
    const existing =
      input.existing?.kind === "account" ? input.existing : undefined;
    const settled = settleForSave(next, existing);
    const tomb = retirementTomb();
    // Collapsed methods are part of the save, and their history is written
    // only after that save commits. With no tomb, the extras stay: dropping
    // them here would lose secrets history cannot record. The pre-collapse
    // account is kept so a failed history write can put those methods back.
    if (settled.retiredPasswords.length > 0 && !tomb) {
      next = {
        ...next,
        methods: settleMethods(next.methods, existing?.methods ?? []),
      };
    } else {
      const restore = next;
      next = settled.account;
      if (tomb && settled.retiredPasswords.length > 0) {
        retirement = {
          tomb,
          passwords: settled.retiredPasswords,
          restore,
        };
      }
    }
  }
  if (next.kind === "credential") {
    const [method = next.method] = settleMethods(
      [next.method],
      input.existing?.kind === "credential" ? [input.existing.method] : [],
    );
    next = { ...next, method };
  }
  return { next, deliveryId, retirement };
}

function saveNameFor(input: EditorPersistInput, typedName: string): string {
  if (input.draft.kind === "account") {
    return (
      resolveAccountSaveName(
        input.draft,
        input.accountNameExplicit ?? false,
        typedName,
      ) ?? typedName
    );
  }
  if (!typedName.trim()) {
    return resolveSaveName(input.draft, false, "") ?? typedName;
  }
  return typedName;
}

/** Seal `draft`. The caller navigates; this only writes. */
export async function persistEditorDraft(
  input: EditorPersistInput,
): Promise<EditorPersistResult> {
  try {
    // Path resolution throws for `..` and over-long names. That refusal is a
    // save result, same as a validation issue, not an unhandled rejection.
    const location = input.locate();
    const rejected = editorSaveIssue(input.draft, {
      accountNameExplicit: input.accountNameExplicit,
      typedName: location.name,
    });
    if (rejected) return { ok: false, message: rejected.message };
    const prepared = await prepareEditorDraft(
      {
        ...input.draft,
        name: saveNameFor(input, location.name),
        folderId: location.folderId,
      },
      input,
    );
    await saveWithCredentials(
      input.writer,
      input.items,
      prepared.next,
      location.folder,
    );
    if (prepared.retirement) {
      try {
        await retireAccountPasswords(
          prepared.retirement.tomb,
          prepared.next.id,
          prepared.retirement.passwords,
        );
      } catch (error) {
        // The vault write already dropped the extra methods. Put them back
        // before the editor reports failure, or the secrets are gone and
        // history has no record of them.
        try {
          await saveWithCredentials(
            input.writer,
            input.items,
            prepared.retirement.restore,
            location.folder,
          );
        } catch (restoreError) {
          const history =
            error instanceof Error
              ? error.message
              : "Could not record the previous password.";
          const restore =
            restoreError instanceof Error
              ? restoreError.message
              : "Could not restore the saved item.";
          throw new Error(`${history} ${restore}`);
        }
        throw error;
      }
    }
    if (prepared.deliveryId) {
      await acknowledgeCertificateDelivery(prepared.deliveryId);
      input.clearDelivery();
    }
    return {
      ok: true,
      id: prepared.next.id,
      folderId: prepared.next.folderId,
    };
  } catch (caught) {
    return {
      ok: false,
      message:
        caught instanceof Error ? caught.message : "Could not save this item.",
    };
  }
}
