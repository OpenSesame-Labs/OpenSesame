import { FIELD_LIMITS } from "@opensesame/app-core/lib/vault/field-limits.js";
import { draftWebsite } from "@opensesame/app-core/lib/vault/new-draft.js";
import {
  type VaultItem,
  definitionFor,
  readItemField,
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
    return host.includes("*") ? "" : host.replace(/^www\./, "");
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

export function namePlaceholder(
  draft: VaultItem,
  mode: "new" | "edit",
): string {
  if (mode === "edit" || draft.name.trim()) return "Name it";
  return descriptiveName(draft) || "Name it";
}
