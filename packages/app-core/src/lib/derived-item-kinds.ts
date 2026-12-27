import { packEntries } from "@opensesame/vault-item-types";

/** Legacy rail orders. Later derived types follow, in id order. */
const LEGACY_ORDER: ReadonlyMap<string, number> = new Map([
  ["account", 0],
  ["card", 30],
  ["note", 60],
]);

/** Directory names the rail already used for the kinds that used to be core. */
const LEGACY_SEGMENT: ReadonlyMap<string, string> = new Map([
  ["account", "accounts"],
  ["card", "cards"],
  ["note", "notes"],
]);

/** Passwords installs everyday types. Developer packs are individual choices,
 * even when access is their first category (for example SSH keys). */
export const DERIVED_ITEM_KINDS: readonly string[] = packEntries()
  .filter((entry) => !entry.categories.includes("developer"))
  .map((entry) => entry.id);

export function derivedKindOrder(id: string, index: number): number {
  return LEGACY_ORDER.get(id) ?? 80 + index;
}

export function derivedKindSegment(id: string, fallback: string): string {
  return LEGACY_SEGMENT.get(id) ?? fallback;
}
