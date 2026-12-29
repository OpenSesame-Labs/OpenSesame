/**
 * The one integration catalog, as every target sees it.
 *
 * `spec/connectors/catalog.json` is the only list of integrations; the Host
 * API projects each row into a provider view (`GET /api/v1/providers`), and
 * `connector-catalog.generated.ts` embeds exactly those views for the client
 * plane. So a provider's name, category, auth kind, scopes, egress and fields
 * are identical in the native binary and here, and nothing in this package
 * re-derives them. Resolve a provider through this module; do not keep a
 * second list (ADR 0139).
 */
import { ProviderSchema } from "@opensesame/contracts";
import type { BoundaryValue } from "@opensesame/os-domain";
import type { ModelApi, Provider } from "./connections.js";
import {
  CATALOG_ALIASES,
  CATALOG_REVISION,
  CATALOG_ROW_JSON,
} from "./connector-catalog.generated.js";

export { CATALOG_REVISION };

/** A provider view as the Host API serves it, mapped to the app's shape. */
export function providerFromView(value: BoundaryValue): Provider {
  return toProvider(ProviderSchema.parse(value));
}

function toProvider(raw: ReturnType<typeof ProviderSchema.parse>): Provider {
  const provider: Provider = {
    id: raw.id,
    displayName: raw.display_name,
    category: raw.category,
    docsUrl: raw.docs_url,
    authKind: raw.auth_kind,
    supportsRefresh: raw.supports_refresh,
    configured: raw.configured,
    autoConfigurable: raw.auto_configurable,
    missingConfig: raw.missing_config,
    callbackUrl: raw.callback_url,
    scopes: raw.scopes,
    egress: {
      scheme: raw.egress.scheme,
      authorities: raw.egress.authorities,
      pathPrefixes: raw.egress.path_prefixes,
    },
    operations: raw.operations,
    configurationFields: raw.connection_configuration_fields.map((field) => ({
      ...field,
      label: field.name
        .replaceAll("_", " ")
        .replace(/^./, (letter) => letter.toUpperCase()),
    })),
  };
  if (raw.model_api) {
    const modelApi: ModelApi = { protocol: raw.model_api.protocol };
    if (raw.model_api.base_url) modelApi.baseUrl = raw.model_api.base_url;
    provider.modelApi = modelApi;
  }
  return provider;
}

function buildCatalog() {
  const byId = new Map<string, { provider: Provider; provenance: string }>();
  const rows = CATALOG_ROW_JSON.map((json) => {
    const raw = ProviderSchema.parse(JSON.parse(json));
    const provider = toProvider(raw);
    byId.set(provider.id, { provider, provenance: raw.provenance_url });
    return provider;
  });
  return { rows, byId };
}

let catalog: ReturnType<typeof buildCatalog> | undefined;
function index() {
  catalog ??= buildCatalog();
  return catalog;
}

/** Every catalog row, in catalog order. */
export function catalogProviders(): readonly Provider[] {
  return index().rows;
}

function isAlias(name: string): name is keyof typeof CATALOG_ALIASES {
  return Object.hasOwn(CATALOG_ALIASES, name);
}

function lookup(idOrAlias: string) {
  const id = isAlias(idOrAlias) ? CATALOG_ALIASES[idOrAlias] : idOrAlias;
  return index().byId.get(id);
}

/** The catalog id an id or alias names, or `undefined` for neither. */
export function canonicalProviderId(idOrAlias: string): string | undefined {
  return lookup(idOrAlias)?.provider.id;
}

/** Read only scalar fields so callers cannot mutate shared catalog data. */
export function catalogField<K extends "displayName" | "authKind" | "category">(
  idOrAlias: string,
  field: K,
): Provider[K] | undefined {
  return lookup(idOrAlias)?.provider[field];
}

export function catalogModelApi(idOrAlias: string): ModelApi | null {
  const api = lookup(idOrAlias)?.provider.modelApi;
  return api ? { ...api } : null;
}

/**
 * Where a row came from, which is not always the provider itself (fnox, for
 * the rows it listed). `undefined` for an id the catalog does not list.
 */
export function catalogProvenanceUrl(idOrAlias: string): string | undefined {
  return lookup(idOrAlias)?.provenance;
}

/**
 * A fresh copy of the row an id or alias names. Callers may adjust their copy
 * (a device's `configured` flag, labelled fields) without touching the
 * catalog.
 */
export function catalogProvider(idOrAlias: string): Provider | undefined {
  const row = lookup(idOrAlias)?.provider;
  return row ? structuredClone(row) : undefined;
}
