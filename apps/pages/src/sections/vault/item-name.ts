import { FIELD_LIMITS } from "@opensesame/app-core/lib/vault/field-limits.js";
import { draftWebsite } from "@opensesame/app-core/lib/vault/new-draft.js";
import {
  type Folder,
  type VaultItem,
  buildRows,
  definitionFor,
  readItemField,
  sortItems,
} from "@opensesame/vault-core";
import {
  displayText,
  findField,
  isConcealedFieldType,
} from "@opensesame/vault-item-types";

function hostname(site: string): string {
  if (!site.trim()) return "";
  try {
    const host = draftWebsite(site.trim().replace(/[?#].*$/, "")).hostname;
    // Chromium serializes wildcard hosts with an escaped asterisk.
    return /\*|%2a/i.test(host) ? "" : host.replace(/^www\./, "");
  } catch {
    return "";
  }
}

// Only read fields approved for the item list. In particular, a note's
// first line and a card's last digits must never become part of a path.
function subtitleParts(draft: VaultItem): string[] {
  const parts: string[] = [];
  const definition = definitionFor(draft);
  if (!definition) return [];
  for (const id of definition.spec.subtitle) {
    const field = findField(definition, id);
    if (
      !field ||
      isConcealedFieldType(field.type) ||
      id === definition.spec.native.secret
    )
      continue;
    const text = displayText(field, readItemField(draft, field)).trim();
    const part = field.type === "url" ? hostname(text) : text;
    if (part) parts.push(part);
  }
  return parts;
}

export function descriptiveName(draft: VaultItem): string {
  const parts: string[] = [];
  if (draft.kind === "account") {
    for (const site of draft.uris) {
      if (site.match === "regex") continue;
      const host = hostname(site.uri);
      if (host) {
        parts.push(host);
        break;
      }
    }
  }
  parts.push(...subtitleParts(draft));
  // Preserve room for the username even for unusually long domains.
  const [host, username] = parts;
  if (draft.kind === "account" && host && username) {
    const budget = FIELD_LIMITS.name - " · ".length;
    const limit = Math.max(Math.floor(budget / 2), budget - username.length);
    if (host.length > limit) parts[0] = `…${host.slice(1 - limit)}`;
  }
  return parts
    .join(" · ")
    .replaceAll("/", "／")
    .replaceAll("\\", "＼")
    .replace(/[\p{Cc}\p{Cf}]/gu, " ")
    .slice(0, FIELD_LIMITS.name)
    .trim();
}

export function namePlaceholder(draft: VaultItem): string {
  const prompt =
    draft.kind === "account"
      ? "Enter a descriptive account name"
      : "Enter a descriptive name";
  return draft.name.trim() ? prompt : descriptiveName(draft) || prompt;
}

// Stored names are visible to metadata-only agents. Use the item's random
// UUID for the usual eight-digit fallback, so the UI can recognize its own
// default without putting usernames or manifest values into metadata.
export function defaultItemName(item: VaultItem): string {
  return `${definitionFor(item)?.spec.title ?? "Item"} ${item.id.slice(0, 8)}`;
}

export function hasDefaultName(item: VaultItem): boolean {
  return /^[0-9a-f]{8}-/.test(item.id) && item.name === defaultItemName(item);
}

export function displayItemName(item: VaultItem): string {
  if (!hasDefaultName(item)) return item.name;
  return descriptiveName(item) || item.name;
}

// Search the visible labels, but give every action the original record.
// In particular pinning, moving or sharing must never save the UI label.
export function displayRows(
  items: VaultItem[],
  folders: Folder[],
  collapsed: ReadonlySet<string>,
  query: string,
) {
  const originals = new Map<VaultItem, VaultItem>();
  const projected = items.map((item) => {
    const name = displayItemName(item);
    if (name === item.name) return item;
    const view = { ...item, name };
    originals.set(view, item);
    return view;
  });
  const rows = buildRows(
    originals.size ? sortItems(projected) : projected,
    folders,
    collapsed,
    query,
  );
  for (const row of rows) {
    if (row.type === "item") row.item = originals.get(row.item) ?? row.item;
  }
  return rows;
}
