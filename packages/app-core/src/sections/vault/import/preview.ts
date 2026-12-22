/**
 * The import preview's view-model: which formats a person may name, where
 * the items will land, what the merge will write, and the facts and rows the
 * sheet draws. Pure — the plan is recomputed from these on every choice, so
 * the commit key can state the real number before anything is sealed.
 */
import type { Folder, VaultItem } from "@opensesame/vault-core";
import {
  ADAPTERS,
  type DraftItem,
  type ImportSummary,
  type ParseResult,
  type SourceId,
  adapterFor,
  summarise,
} from "../../../lib/vault/import/index.js";
import {
  type MergeOptions,
  type MergePlan,
  planMerge,
} from "../../../lib/vault/import/merge.js";
import type { ImportStage } from "./model.js";

/** Rows drawn in the preview before it collapses to a count. */
export const PREVIEW_LIMIT = 60;

/** What the file picker offers — the front door's picker offers the same. */
export { IMPORT_ACCEPT } from "../../../lib/vault/pending-import.js";

function productOf(label: string): string {
  return label.split(" (")[0] ?? label;
}

/**
 * `ADAPTERS` is ordered by detection priority, which is meaningless to
 * someone hunting for their own product: listed by product name, with the
 * registry's order kept within a product so the richer format comes first.
 */
export const LISTED_ADAPTERS: readonly Readonly<{
  id: SourceId;
  label: string;
}>[] = ADAPTERS.map((adapter, index) => ({ adapter, index }))
  .sort(
    (a, b) =>
      productOf(a.adapter.label).localeCompare(productOf(b.adapter.label)) ||
      a.index - b.index,
  )
  .map(({ adapter }) => ({ id: adapter.id, label: adapter.label }));

export function formatLabel(source: SourceId): string {
  return adapterFor(source)?.label ?? source;
}

export function defaultFolderName(source: SourceId): string {
  return `Imported from ${adapterFor(source)?.shortName ?? "another manager"}`;
}

export type FolderMode = "keep" | "single" | "none";

/** Where the person said the items should land, and whether to skip copies. */
export type LandingChoice = Readonly<{
  mode: FolderMode;
  folderName: string;
  skipDuplicates: boolean;
}>;

/**
 * An export with folders keeps them; one without (every browser) is better
 * gathered under one name the person can find again.
 */
export function landingDefaults(result: ParseResult): LandingChoice {
  return {
    mode: result.items.some((item) => item.folder) ? "keep" : "single",
    folderName: defaultFolderName(result.source),
    skipDuplicates: true,
  };
}

export function mergeOptionsFor(
  choice: LandingChoice,
  source: SourceId,
): MergeOptions {
  return {
    intoFolder:
      choice.mode === "single"
        ? choice.folderName.trim() || defaultFolderName(source)
        : null,
    keepFolders: choice.mode === "keep",
    skipDuplicates: choice.skipDuplicates,
  };
}

export function planImport(
  result: ParseResult,
  items: VaultItem[],
  folders: Folder[],
  choice: LandingChoice,
): MergePlan {
  return planMerge(
    result.items,
    items,
    folders,
    mergeOptionsFor(choice, result.source),
  );
}

export type Fact = Readonly<{ key: string; value: string }>;

/** The summary's counts, each stated once when it is not zero. */
type Counted = Exclude<keyof ImportSummary, "folders">;

const COUNTED: readonly (readonly [Counted, string])[] = [
  ["logins", "Logins"],
  ["passkeys", "Passkeys"],
  ["cards", "Cards"],
  ["notes", "Notes"],
  ["secrets", "Secrets"],
  ["withTotp", "With a 2FA code"],
  ["withoutPassword", "Logins without a password"],
];

/** What the file holds, stated once as facts beside its format. */
export function previewFacts(result: ParseResult, plan: MergePlan): Fact[] {
  const summary = summarise(result.items);
  const facts: Fact[] = [{ key: "Format", value: formatLabel(result.source) }];
  for (const [field, key] of COUNTED) {
    const count = summary[field];
    if (count > 0) {
      facts.push({ key, value: String(count) });
    }
  }
  if (summary.folders.length > 0) {
    facts.push({ key: "Folders", value: String(summary.folders.length) });
  }
  if (plan.duplicates.length > 0) {
    facts.push({
      key: "Already here",
      value: `${plan.duplicates.length} by name and username`,
    });
  }
  if (result.skipped.length > 0) {
    facts.push({ key: "Left out", value: String(result.skipped.length) });
  }
  // What the format cannot carry is read, not hovered: a fact, said once.
  for (const warning of result.warnings) {
    facts.push({ key: "Note", value: warning });
  }
  return facts;
}

/** The folders the export names, for the "recreate" choice. */
export function exportFolders(result: ParseResult): string[] {
  return summarise(result.items).folders;
}

export function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** The commit key's words: the real number the merge will write. */
export function commitLabel(plan: MergePlan): string {
  return plan.items.length === 0
    ? "Nothing to import"
    : `Import ${plural(plan.items.length, "item", "items")}`;
}

export type PreviewRow = Readonly<{
  id: string;
  name: string;
  detail: string;
  folder: string;
}>;

/** Rows drawn, and how many more the file holds. */
export type PreviewRows = Readonly<{ rows: PreviewRow[]; hidden: number }>;

/** The first `PREVIEW_LIMIT` items as rows, and how many more there are. */
export function previewRows(plan: MergePlan, folders: Folder[]): PreviewRows {
  const names = new Map<string, string>();
  for (const folder of [...folders, ...plan.newFolders]) {
    names.set(folder.id, folder.name);
  }
  const rows = plan.items.slice(0, PREVIEW_LIMIT).map((item) => ({
    id: item.id,
    name: item.name,
    detail:
      item.kind === "account"
        ? item.username || "—"
        : item.kind === "secret"
          ? "secret"
          : "—",
    folder: item.folderId ? (names.get(item.folderId) ?? "—") : "—",
  }));
  return { rows, hidden: plan.items.length - rows.length };
}

/** What landed, as the done card's facts. */
export function doneFacts(done: {
  added: number;
  skipped: number;
  restored: boolean;
  updated?: number;
}): Fact[] {
  const facts: Fact[] = [{ key: "Added", value: String(done.added) }];
  if ((done.updated ?? 0) > 0) {
    facts.push({ key: "Updated", value: String(done.updated) });
  }
  if (done.skipped > 0) {
    facts.push({ key: "Already here", value: String(done.skipped) });
  }
  facts.push({ key: "Sealed under", value: "this vault's key" });
  if (!done.restored) {
    facts.push({ key: "Export file", value: "plain text — delete it" });
  }
  return facts;
}

/**
 * A type's own import: what the Import key in one type's list brings in. The
 * file picker is narrowed to the files that carry that kind, and of what the
 * file holds only that kind lands; the whole vault's Import, beside its name
 * in the header, is the one that takes every kind and restores backups.
 */
export type ImportScope = Readonly<{
  typeId: string;
  kind: DraftItem["kind"];
  /** The type's name in prose: "Logins", "Cards". */
  label: string;
}>;

/** The vault types an import can land, by the draft kind each takes. */
const SCOPED_KINDS = new Map<string, DraftItem["kind"]>([
  ["account", "account"],
  ["passkey", "passkey"],
  ["card", "card"],
  ["note", "note"],
  ["secret", "secret"],
]);

/** Exports of other managers: every kind but a bare secret comes in one. */
const MANAGER_ACCEPT = ".csv,.json,.1pux,.zip,.kdbx,text/csv,application/json";
/** A secret also arrives as a dotenv file or text shared to the app. */
const SECRET_ACCEPT = `.env,.txt,text/plain,${MANAGER_ACCEPT}`;

/** A type's plural as it reads mid-sentence: "Cards" → "cards", "API keys" kept. */
export function typeProse(label: string): string {
  const [first = "", second = ""] = label;
  return second !== "" && second === second.toLowerCase()
    ? first.toLowerCase() + label.slice(1)
    : label;
}

/** The scope a type's list imports under, or null when no import lands it. */
export function importScopeFor(
  typeId: string,
  label: string,
): ImportScope | null {
  const kind = SCOPED_KINDS.get(typeId);
  return kind ? { typeId, kind, label } : null;
}

/** The file picker's filter for a scope: only files that can carry its kind. */
export function scopedAccept(scope: ImportScope): string {
  return scope.kind === "secret" ? SECRET_ACCEPT : MANAGER_ACCEPT;
}

/**
 * A stage as one type's import sees it. A backup or a store manifest is the
 * whole vault's, so it is named and sent to the header's Import; a preview
 * keeps only the scope's kind and says how many others it left behind.
 */
export function scopeStage(
  stage: ImportStage,
  scope: ImportScope | null,
): { stage: ImportStage; error: string | null } | null {
  if (scope === null) return null;
  const label = typeProse(scope.label);
  if (stage.step === "sealed" || stage.step === "manifest") {
    return {
      stage: { step: "unreadable", fileName: stage.fileName },
      error:
        "That file is an encrypted OpenSesame export. Use Import into vault, beside the vault's name, to bring it in.",
    };
  }
  if (stage.step !== "preview") return null;
  const kept = stage.result.items.filter((item) => item.kind === scope.kind);
  const left = stage.result.items.length - kept.length;
  if (kept.length === 0) {
    return {
      stage: { step: "unreadable", fileName: stage.fileName },
      error: `That file holds no ${label}.`,
    };
  }
  if (left === 0) return null;
  const warning = `${plural(left, "item", "items")} that ${left === 1 ? "is" : "are"} not ${label} stay out of this import.`;
  return {
    stage: {
      ...stage,
      result: {
        ...stage.result,
        items: kept,
        warnings: [...stage.result.warnings, warning],
      },
    },
    error: null,
  };
}
