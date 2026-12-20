import { isCreatableItemKind } from "@opensesame/app-core/lib/item-kinds.js";
import { itemCreatePath } from "@opensesame/app-core/lib/vault/item-path.js";
import { resolveFilterSlug } from "@opensesame/app-core/lib/vault-filter-slug.js";
import { itemTypeRegistry } from "@opensesame/vault-core";
import { useNarrow } from "./use-narrow.js";

/** The three panes a phone shows one at a time. */
export type VaultPane = "tree" | "list" | "detail";

/** Where a phone's "all items" list lives: its bare `/vault` is the tree. */
export const PHONE_ALL_ITEMS = "/vault?f=all";

/**
 * Where "back to the list" goes from an item.
 *
 * The active filter and folder travel in the query string, so going back keeps
 * them. A phone's bare `/vault` is the section tree, not a list, so an item
 * reached without a filter (a deep link, a save) goes back to the list of
 * everything rather than a screen further up than the button promises.
 */
export function vaultListPath(search: string, narrow: boolean): string {
  if (!narrow) return `/vault${search}`;
  const kept = listParams(search);
  // A search narrows a list; on its own it names none.
  if (!kept.has("f") && !kept.has("folder")) kept.set("f", "all");
  return `/vault?${kept.toString()}`;
}

/** The query keys that name a list: its filter, folder and search. */
const LIST_KEYS = ["f", "folder", "q"] as const;

function listParams(search: string): URLSearchParams {
  const params = new URLSearchParams(search);
  const kept = new URLSearchParams();
  for (const key of LIST_KEYS) {
    const value = params.get(key);
    if (value !== null) kept.set(key, value);
  }
  return kept;
}

/**
 * The list a page was reached from, as a query string (`?f=note`, or empty).
 * Creating or editing an item carries it, so saving lands on the new item
 * with the list it was made from still chosen, not back on "all items".
 */
export function listContext(search: string): string {
  const kept = listParams(search).toString();
  return kept ? `?${kept}` : "";
}

/** A link search without the list keys: what a creation link may prefill. */
export function withoutListContext(search: URLSearchParams): URLSearchParams {
  const rest = new URLSearchParams(search);
  for (const key of LIST_KEYS) if (key !== "folder") rest.delete(key);
  return rest;
}

/** The way back from an item: where it goes, and what the key says. */
export type VaultListWay = { listPath: string; backLabel: string };

export function useVaultList(search: string): VaultListWay {
  const listPath = vaultListPath(search, useNarrow());
  return { listPath, backLabel: vaultBackLabel(listPath) };
}

/**
 * The list an editor was opened from, read from the editor's own query, and
 * the way back to it: saving or closing returns there.
 */
export type OpenedFromList = { fromList: string; listPath: string };

export function useOpenedFromList(search: URLSearchParams): OpenedFromList {
  const fromList = listContext(`?${search.toString()}`);
  return { fromList, listPath: useVaultList(fromList).listPath };
}

/**
 * The tree's current entry. The bare vault is "all items" on a desktop; on a
 * phone that entry has its own address, and the cursor has to stand on it.
 */
export function treeCurrent(selected: string, allTo: string): string {
  return selected === "/vault" ? allTo : selected;
}

/** The tree's "all items" entry: the vault itself, or a phone's list of it. */
export function useVaultAllTo(): string {
  return useNarrow() ? PHONE_ALL_ITEMS : "/vault";
}

function vaultBackLabel(listPath: string): string {
  return listPath === "/vault" || listPath === PHONE_ALL_ITEMS
    ? "Back to all items"
    : "Back to list";
}

/**
 * The pane a phone shows: the section tree on the bare `/vault`, a list when a
 * filter or folder is named, the buffer under `/vault/…`. A desktop draws every
 * pane and never reads this.
 */
export function vaultPane(
  pathname: string,
  params: URLSearchParams,
): VaultPane {
  if (pathname !== "/vault" && pathname !== "/vault/") return "detail";
  return params.has("f") || params.has("folder") ? "list" : "tree";
}

/**
 * Where a list's New item goes. A filtered "+ new" creates the filter's kind
 * only when that kind may be created on this installation (SURFACE-08);
 * otherwise the default kind. The link carries the list's folder and filter,
 * so saving lands on the new item with that list still chosen.
 */
export function listCreatePath(params: URLSearchParams): string {
  const filter = resolveFilterSlug(params.get("f") ?? "all");
  return itemCreatePath(
    itemTypeRegistry().has(filter) && isCreatableItemKind(filter)
      ? filter
      : undefined,
    params.get("folder"),
    params.get("f"),
  );
}
