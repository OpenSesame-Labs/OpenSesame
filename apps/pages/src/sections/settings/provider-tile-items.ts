/**
 * Which connector tiles an Integrations section draws on this device, and so
 * whether the section draws at all. The page, the rail and the phone's page
 * index all ask here, so none lists a section or a tile the page leaves out
 * (ADR 0158: a row acts, or it is not drawn).
 */

import {
  INTEGRATIONS,
  type Integration,
} from "@opensesame/app-core/lib/capabilities/integrations.js";
import {
  byoProvidersFirst,
  isConnectionCatalogProvider,
} from "@opensesame/app-core/lib/catalog-provider.js";
import type { TileRoad } from "@opensesame/app-core/lib/connect-roads.js";
import type {
  Provider,
  ProviderCategory,
} from "@opensesame/app-core/lib/connections.js";
import { getBundledProviders } from "@opensesame/app-core/lib/embedded-catalog.js";
import { HISTORY_BACKUP_GROUPS } from "@opensesame/app-core/lib/history-backups.js";
import { connectorPath } from "@opensesame/app-core/sections/connections/path.js";

const INTEGRATION_CATEGORIES: ReadonlySet<ProviderCategory> = new Set(
  INTEGRATIONS.flatMap((integration) => integration.providerCategories),
);

const HISTORY_ROADS = new Set(
  HISTORY_BACKUP_GROUPS.flatMap((group) => group.providerIds),
);

/**
 * A git history road is drawn under Backups whatever its catalog category:
 * the one catalog (ADR 0139) files password-store under local storage, as
 * Fnox does, but here it is configured beside the forges (ADR 0142).
 */
function placed(provider: Provider): Provider {
  return HISTORY_ROADS.has(provider.id)
    ? { ...provider, category: "backup_recovery" }
    : provider;
}

/**
 * `href` is the connector's page, or null where only the tile's own enable
 * switch acts (`TileRoad`): a tile never links to a page nothing routes.
 */
export type ProviderTileItem = { provider: Provider; href: string | null };

/** One category's bundled brokers; the caller's road gates each tile. */
function bindingItems(
  providers: readonly Provider[],
): Map<ProviderCategory, Provider[]> {
  const grouped = new Map<ProviderCategory, Provider[]>();
  for (const provider of providers) {
    if (!isConnectionCatalogProvider(provider)) continue;
    if (!INTEGRATION_CATEGORIES.has(provider.category)) continue;
    const items = grouped.get(provider.category) ?? [];
    items.push(provider);
    grouped.set(provider.category, items);
  }
  return grouped;
}

/**
 * One category's tiles, BYO first then catalog order, keeping connectors
 * with something to offer on this device (`tile`): a link to a page that has
 * something to do, or a switch that acts without one. Never a row that leads
 * to a dead end.
 */
export function providerTileItems(
  category: ProviderCategory,
  tile: (provider: Provider) => TileRoad | null,
): ProviderTileItem[] {
  // A tile list only needs its own category. Do not sort the entire catalog
  // and build every other group again for each mounted list.
  const providers = getBundledProviders()
    .filter(
      (provider) =>
        (HISTORY_ROADS.has(provider.id)
          ? "backup_recovery"
          : provider.category) === category,
    )
    .map(placed);
  const items: ProviderTileItem[] = [];
  for (const provider of byoProvidersFirst(
    bindingItems(providers).get(category) ?? [],
  )) {
    const road = tile(provider);
    if (road === null) continue;
    items.push({
      provider,
      href:
        road === "page"
          ? connectorPath(provider.id, undefined, "/settings/connections")
          : null,
    });
  }
  return items;
}

/**
 * Does the section draw a provider tile? A subheader over
 * nothing is not drawn — the way a group with nothing in it is absent.
 */
export function integrationCandidates() {
  // Visibility only needs one actionable provider. Skip sorting, paths and
  // tile construction and share one grouping across this visibility pass.
  return bindingItems(getBundledProviders().map(placed));
}

export function integrationDraws(
  integration: Integration,
  tile: (provider: Provider) => TileRoad | null,
  candidates = integrationCandidates(),
): boolean {
  return integration.providerCategories.some(
    (category) =>
      candidates.get(category)?.some((provider) => tile(provider) !== null) ??
      false,
  );
}
