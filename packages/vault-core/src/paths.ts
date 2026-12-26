import {
  deriveAccountDisplayName,
  itemDisplayName,
} from "./display-name.js";
import { itemTypeId, typeExtension } from "./item-types.js";
import type { Folder, LegacyItemKind, VaultItem } from "./model.js";

/** Items are files; the type is the extension. One vocabulary for the tree,
    the editor's type selector, and search.

    Every extension — these included — is declared by the item type's own
    definition (ADR 0087 §1); this table is the fallback for a caller holding
    a legacy kind and no item. */
export const KIND_EXT = {
  account: ".account",
  passkey: ".passkey",
  card: ".card",
  secret: ".secret",
  drop: ".drop",
  note: ".note",
  certificate: ".cert",
} satisfies Record<LegacyItemKind, string>;

/** The extension for any item, plugin-defined types included. */
export function itemExtension(item: VaultItem): string {
  return typeExtension(itemTypeId(item));
}

export function pathSegment(name: string): string {
  return (name.trim() || "Untitled").replaceAll("/", "／");
}

/**
 * One path segment for an item. A derived account label may contain `/`
 * (`example.com/niri`); that stays one segment. Accounts that share that
 * label are disambiguated with a stable prefix of the item id, so sealing
 * the derived name does not change the path.
 */
export function itemPathSegment(item: VaultItem): string {
  const shown = itemDisplayName(item);
  const stored = item.name.trim();
  if (item.kind === "account" && shown !== "") {
    const derived = deriveAccountDisplayName(item);
    // A sealed `host/user` matches the label, so two accounts for the same
    // site and username would share one path. Tag those, and any label that
    // still differs from the stored name. An explicit title stays bare.
    const derivedLabel =
      derived !== null && (stored === derived || shown === derived);
    if (shown !== stored || derivedLabel) {
      const tag = item.id.replaceAll("-", "").slice(0, 8);
      return pathSegment(`${shown} ${tag}`);
    }
  }
  return pathSegment(shown || stored);
}

export function itemPath(item: VaultItem, folders: Folder[]): string {
  const label = itemPathSegment(item);
  const folder = folders.find((candidate) => candidate.id === item.folderId);
  return folder ? `${pathSegment(folder.name)}/${label}` : label;
}

export function tombPath(tomb: string, path: string | null): string {
  return `${tomb}:/${path ?? ""}`;
}
