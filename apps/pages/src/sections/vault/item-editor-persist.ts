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
import { FIELD_LIMITS } from "@opensesame/app-core/lib/vault/field-limits.js";
import { resolveItemPath } from "@opensesame/app-core/lib/vault/item-path.js";
import { retireAccountPasswords } from "@opensesame/app-core/lib/vault/password-history.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import { validateWebsitePatterns } from "@opensesame/app-core/lib/vault/website-pattern.js";
import { normalizeAccountWebsites } from "@opensesame/app-core/lib/vault/website-uri.js";
import { isString } from "@opensesame/os-domain";
import {
  type AccountItem,
  type Folder,
  type VaultItem,
  boundCredentialName,
  definitionFor,
  itemDisplayName,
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
import {
  commitSavedAccount,
  restoreRetiredPasswords,
} from "./commit-saved-account.js";

export type EditorPersistResult =
  | { ok: true; id: string; folderId: string | null }
  | { ok: false; message: string };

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
  accountNameExplicit?: boolean;
  /** Passwords removed when the editor opened, still owed to history. */
  retiredPasswords?: readonly RetiredAccountPassword[];
  /**
   * Tomb the editor opened this item against. Required when passwords are
   * retired. History is written only when the save still sees this tomb.
   */
  openedTomb?: string;
  /** Called after removed passwords are in history and the stripped item is stored. */
  onRetiredRecorded?: () => void;
  pendingDeliveryId: string | undefined;
  issuanceKey: string;
  rememberIssued: (next: VaultItem, deliveryId: string | undefined) => void;
  clearDelivery: () => void;
};

function accountPasswordEmpty(account: AccountItem): boolean {
  const method = primaryPasswordMethod(account) ?? passwordMethod(account);
  if (!method) return false;
  // Legacy pepper seals and Sphinx keep the password outside `secret`.
  if (method.sealed || method.generator.id === "sphinx") return false;
  return method.secret.trim() === "";
}

/** What blocks save before sealing. Null when the draft can be saved. */
export function editorSaveIssue(
  draft: VaultItem,
  input: { accountNameExplicit?: boolean; typedName?: string },
): EditorSaveIssue | null {
  if (draft.kind === "account") {
    const resolved = resolveAccountSaveName(
      draft,
      input.accountNameExplicit ?? false,
      input.typedName ?? draft.name,
    );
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
  const trimmed = (input.typedName ?? draft.name).trim();
  if (!trimmed && draft.kind !== "certificate") {
    const derived = resolveSaveName(draft, false, "");
    // A new secret or credential has no stored title yet. Save labels it
    // (Untitled, or the account it was bound to). Clearing a title that was
    // already stored still has to be replaced or derived.
    if (!derived && !unlabeledDraft(draft)) {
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
    }
  }
  return null;
}

/**
 * @deprecated Use `editorSaveIssue` for focus-aware validation.
 *
 * Forwards `accountNameExplicit` and `typedName` the way save does.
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

type PreparedEditorDraft = {
  next: VaultItem;
  deliveryId: string | undefined;
  retiredPasswords: readonly RetiredAccountPassword[];
};

/**
 * Why this save must not write history or a stripped account. Null when the
 * vault is still the one the editor opened.
 */
function openedTombProblem(input: EditorPersistInput): string | null {
  const snapshot = vaultStore.getSnapshot();
  if (snapshot.status !== "unlocked") {
    return "Unlock the vault before saving so removed passwords stay in history.";
  }
  const opened = input.openedTomb;
  if (opened === undefined || opened === "" || snapshot.tomb !== opened) {
    return "The vault changed before this item could be saved.";
  }
  return null;
}

/**
 * The wrong-tomb portion of `openedTombProblem`, for the one write a locked
 * vault still attempts. Only an unlocked vault can receive a write at all, so
 * a locked snapshot gates nothing here; but between that snapshot and the
 * write the scope can be replaced, and an account's secrets must not land in
 * whatever vault answers the write. While nothing is unlocked the store
 * refuses the write itself, so there is nothing to gate.
 */
function wrongTombRefusal(input: EditorPersistInput): string | null {
  const snapshot = vaultStore.getSnapshot();
  if (snapshot.status !== "unlocked") return null;
  const opened = input.openedTomb;
  if (opened === undefined || opened === "" || snapshot.tomb !== opened) {
    return "The vault changed before this item could be saved.";
  }
  return null;
}

function historyTomb(input: EditorPersistInput): string {
  const problem = openedTombProblem(input);
  if (problem) throw new Error(problem);
  const opened = input.openedTomb;
  if (opened === undefined || opened === "") {
    throw new Error("The vault changed before this item could be saved.");
  }
  return opened;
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
  let retiredPasswords: readonly RetiredAccountPassword[] = [];
  if (next.kind === "account") {
    next = { ...next, uris: normalizeAccountWebsites(next.uris) };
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
    const settled = settleForSave(
      next,
      input.existing?.kind === "account" ? input.existing : undefined,
      input.retiredPasswords,
    );
    next = settled.account;
    retiredPasswords = settled.retiredPasswords;
  }
  if (next.kind === "credential") {
    const [method = next.method] = settleMethods(
      [next.method],
      input.existing?.kind === "credential" ? [input.existing.method] : [],
    );
    next = { ...next, method };
  }
  return { next, deliveryId, retiredPasswords };
}

/**
 * A derived title is a label, not a folder. `example.com/ada` stays that
 * string, in the folder locate already chose. It still has to pass locate's
 * refusals: `..` and a name past the shared limit are not sealed.
 *
 * The `./` prefix forces the path parser. A title with no slash would
 * otherwise skip the refusals a typed path gets once a slash appears.
 */
function assertDerivedTitleLocatable(name: string): void {
  resolveItemPath(`./${name}`, null, []);
  // `host/../user` resolves, but the sealed label would still contain `..`.
  if (name.split("/").some((part) => part === "..")) {
    throw new Error("The path cannot go above the vault root.");
  }
  // A typed path keeps only the leaf. A derived title keeps the whole label,
  // so the label itself has to fit in one name.
  if (name.length > FIELD_LIMITS.name) {
    throw new Error(`A name can be at most ${FIELD_LIMITS.name} characters.`);
  }
}

/** A draft that was never titled. Save can still label it. */
function unlabeledDraft(draft: VaultItem): boolean {
  return (
    draft.name.trim() === "" &&
    (draft.kind === "secret" || draft.kind === "credential")
  );
}

/**
 * A findable label for a secret or credential the person did not title.
 * A credential bound to an account takes that account's name. Anything else
 * uses the list label, which is never the secret itself.
 */
function labelForUnnamed(input: EditorPersistInput): string {
  const { draft } = input;
  if (draft.kind === "credential" && draft.accountId) {
    const account = input.items.find(
      (item): item is AccountItem =>
        item.kind === "account" &&
        item.id === draft.accountId &&
        item.deletedAt == null,
    );
    if (account) {
      return boundCredentialName(account.name, draft.method, [draft.method]);
    }
  }
  const shown = itemDisplayName({ ...draft, name: "" });
  return shown.trim() === "" ? "Untitled" : shown;
}

function saveNameFor(input: EditorPersistInput, typedName: string): string {
  if (input.draft.kind === "account") {
    const explicit = input.accountNameExplicit ?? false;
    const derived = resolveAccountSaveName(input.draft, explicit, typedName);
    const named = derived ?? typedName;
    // An explicit title is the leaf locate already accepted. A title derived
    // from the username has not been through that check.
    if (derived !== null && !(explicit && typedName.trim() === derived)) {
      assertDerivedTitleLocatable(named);
    }
    return named;
  }
  if (!typedName.trim()) {
    const derived = resolveSaveName(input.draft, false, "");
    if (derived !== null) {
      assertDerivedTitleLocatable(derived);
      return derived;
    }
    if (unlabeledDraft(input.draft)) return labelForUnnamed(input);
    return typedName;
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
    // saveNameFor applies the same refusal to a derived title locate never saw.
    const location = input.locate();
    const rejected = editorSaveIssue(input.draft, {
      accountNameExplicit: input.accountNameExplicit,
      typedName: location.name,
    });
    if (rejected) return { ok: false, message: rejected.message };
    const saveName = saveNameFor(input, location.name);
    const prepared = await prepareEditorDraft(
      { ...input.draft, name: saveName, folderId: location.folderId },
      input,
    );
    const retired = prepared.retiredPasswords;
    let retiredHistoryRecorded = false;
    if (prepared.next.kind === "account" && retired.length > 0) {
      const account = prepared.next;
      const write = (item: VaultItem) =>
        saveWithCredentials(input.writer, input.items, item, location.folder);
      // Read again at the write. A snapshot from prepare would miss a lock
      // or a switch that landed while the draft was settling.
      const snapshot = vaultStore.getSnapshot();
      // A locked vault cannot take history. Put the removed secrets back on
      // the one write. A lock is not a tomb mismatch.
      if (snapshot.status !== "unlocked") {
        // The store refuses the write while nothing is open. Between this
        // snapshot and the write the scope can still be replaced, so the
        // write re-checks that the vault now answering is the opened one.
        const save = async (item: VaultItem) => {
          const refused = wrongTombRefusal(input);
          if (refused) throw new Error(refused);
          await write(item);
        };
        await save(restoreRetiredPasswords(account, retired));
      } else {
        const problem = openedTombProblem(input);
        // Refuse before any write. A holding account saved first would commit
        // the draft into whatever vault is open now.
        if (problem) return { ok: false, message: problem };
        // Every vault write re-checks the opened tomb. The retire callback
        // is not the only gate: the strip write has to refuse a switch too.
        const save = async (item: VaultItem) => {
          const refused = openedTombProblem(input);
          if (refused) throw new Error(refused);
          await write(item);
        };
        await commitSavedAccount(
          save,
          async (entries) => {
            const secrets = entries.filter((entry) => entry.password !== "");
            if (secrets.length === 0) return;
            const tomb = historyTomb(input);
            await retireAccountPasswords(tomb, account.id, secrets);
          },
          account,
          retired,
        );
        retiredHistoryRecorded = true;
      }
    } else {
      await saveWithCredentials(
        input.writer,
        input.items,
        prepared.next,
        location.folder,
      );
    }
    if (prepared.deliveryId) {
      await acknowledgeCertificateDelivery(prepared.deliveryId);
      input.clearDelivery();
    }
    if (retiredHistoryRecorded) input.onRetiredRecorded?.();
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
