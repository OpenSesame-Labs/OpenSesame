import { expect, it } from "vitest";
import { modelApiOf } from "./ai-model-provider.js";
import {
  CATALOG_ALIASES,
  CATALOG_ROW_JSON,
} from "./connector-catalog.generated.js";
import {
  canonicalProviderId,
  catalogField,
  catalogProvenanceUrl,
  catalogProvider,
  catalogProviders,
} from "./connector-catalog.js";

it("indexes catalog fields and source URLs in the original order", () => {
  const rows = catalogProviders();
  expect(rows).toHaveLength(CATALOG_ROW_JSON.length);
  for (const [i, json] of CATALOG_ROW_JSON.entries()) {
    const source = JSON.parse(json);
    expect(rows[i]?.id).toBe(source.id);
    expect(catalogField(source.id, "displayName")).toBe(source.display_name);
    expect(catalogField(source.id, "authKind")).toBe(source.auth_kind);
    expect(catalogField(source.id, "category")).toBe(source.category);
    expect(catalogProvenanceUrl(source.id)).toBe(source.provenance_url);
    expect(modelApiOf(source.id)).toEqual(rows[i]?.modelApi ?? null);
  }
});

it("resolves aliases for each projection and rejects unknown keys", () => {
  for (const [alias, id] of Object.entries(CATALOG_ALIASES)) {
    expect(canonicalProviderId(alias)).toBe(id);
    expect(catalogField(alias, "authKind")).toBe(catalogProvider(id)?.authKind);
    expect(catalogProvenanceUrl(alias)).toBe(catalogProvenanceUrl(id));
    expect(modelApiOf(alias)).toEqual(modelApiOf(id));
  }
  for (const id of ["", "not-a-provider", "__proto__", "toString"]) {
    expect(canonicalProviderId(id)).toBeUndefined();
    expect(catalogProvenanceUrl(id)).toBeUndefined();
    expect(catalogField(id, "category")).toBeUndefined();
    expect(catalogProvider(id)).toBeUndefined();
    expect(modelApiOf(id)).toBeNull();
  }
});

it("isolates edits to model settings and full provider copies", () => {
  const provider = catalogProvider("openai");
  const api = modelApiOf("openai");
  if (!provider || !api) throw new Error("Missing model provider");
  const original = modelApiOf("openai");
  api.baseUrl = "https://example.org";
  provider.egress.authorities.push("local-only");
  expect(modelApiOf("openai")).toEqual(original);
  expect(catalogProvider("openai")?.egress.authorities).not.toContain(
    "local-only",
  );
});
