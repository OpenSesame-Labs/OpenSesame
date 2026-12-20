import { isCreatableItemKind } from "@opensesame/app-core/lib/item-kinds.js";
import { itemCreatePath } from "@opensesame/app-core/lib/vault/item-path.js";
import { resolveFilterSlug } from "@opensesame/app-core/lib/vault-filter-slug.js";
import { itemTypeRegistry } from "@opensesame/vault-core";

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
