/** @vitest-environment node */

import { isConnectionCatalogProvider } from "@opensesame/app-core/lib/catalog-provider.js";
import { catalogProvider } from "@opensesame/app-core/lib/connector-catalog.js";
import { getBundledProviders } from "@opensesame/app-core/lib/embedded-catalog.js";
import { mergeVercelCatalog } from "@opensesame/app-core/lib/vercel-connect-catalog.js";
import { describe, expect, it, vi } from "vitest";
import { API_FAMILIES } from "../../src/sections/connections/catalog-families.ts";
import { curatedCatalogProviders } from "../../src/sections/connections/catalog-selection.ts";
import { catalogPageItems } from "../../src/sections/connections/page-tree.ts";
import { nativeAuthFieldViolations } from "./native-browser-auth-field-contract.mjs";
import {
  nativeCatalogRouteRow,
  waitForModelProviderSheetKeyField,
} from "./native-browser-catalog-journey.mjs";
import {
  NATIVE_CANONICAL_CATALOG_IDS,
  nativeAuthFieldMethods,
  nativeCanonicalRouteProvider,
} from "./native-browser-catalog-projection.mjs";

const families = API_FAMILIES.flatMap((family) => {
  const provider = nativeCanonicalRouteProvider(family.id);
  return provider ? [{ family, provider }] : [];
});

it("requires every actual featured and family Add card in the native inventory", () => {
  const providers = mergeVercelCatalog(getBundledProviders()).filter(
    isConnectionCatalogProvider,
  );
  const rendered = curatedCatalogProviders(providers, {
    includeFeatured: true,
    includeFamilies: true,
  }).map((provider) => provider.id);
  const rail = catalogPageItems(providers).map((row) => row.id);
  // Family aliases resolve to their real canonical catalog rows in both views.
  // Researched presets also have catalog rows: no browse tile is render-only.
  expect(rendered.filter((id) => !rail.includes(id)).sort()).toEqual([]);
  expect(NATIVE_CANONICAL_CATALOG_IDS).toEqual(rendered);
  expect(new Set(NATIVE_CANONICAL_CATALOG_IDS).size).toBe(rendered.length);
  expect(rail.every((id) => NATIVE_CANONICAL_CATALOG_IDS.includes(id))).toBe(
    true,
  );
});

it("resolves the actual AWS family route through its bundled Secrets Manager alias", () => {
  const family = API_FAMILIES.find((entry) => entry.id === "aws");
  const provider = nativeCanonicalRouteProvider("aws");
  expect(getBundledProviders().some((entry) => entry.id === "aws")).toBe(false);
  expect(provider).toEqual({
    id: "aws-secrets-manager",
    name: catalogProvider("aws")?.displayName,
  });
  expect(provider?.name).toBe("AWS Secrets Manager");
  expect(provider?.name).not.toBe(family?.name);
  expect(families.map(({ family }) => family.id)).toContain("aws");
  const methods = nativeAuthFieldMethods(provider.id);
  expect(nativeAuthFieldMethods("aws")).toEqual(methods);
  expect(methods).toMatchObject([
    {
      id: "api-key",
      fields: expect.arrayContaining(
        ["region", "access_key_id", "secret_access_key"].map((id) =>
          expect.objectContaining({
            id,
            secret: id === "secret_access_key",
            required: true,
          }),
        ),
      ),
    },
  ]);
  const unexpected = [
    { label: "Token endpoint", type: "url", readOnly: false },
    { label: "Client secret", type: "password", readOnly: false },
  ];
  expect(
    nativeAuthFieldViolations(methods, {
      methodChoiceCount: 1,
      methodLabel: methods[0].label,
      selections: {},
      inputs: unexpected,
    }),
  ).toEqual(unexpected);
});

it.each(families)(
  "resolves $family.id by the production route identity",
  ({ family, provider }) => {
    const row = {
      id: family.id,
      name: family.name,
      href: `/connections/${encodeURIComponent(family.id)}`,
      capability: null,
    };
    expect(nativeCatalogRouteRow(row)).toEqual({
      ...row,
      id: provider.id,
      name: provider.name,
      catalogId: family.id,
    });
    expect(row.name).toBe(family.name);
    expect(row.id).toBe(family.id);
  },
);

it("preserves an unprojected tile without inventing another provider", () => {
  const row = { id: "unprojected-fixture-only", name: "Unprojected fixture" };
  expect(nativeCanonicalRouteProvider(row.id)).toBeNull();
  expect(nativeCatalogRouteRow(row)).toBe(row);
});

describe("waitForModelProviderSheetKeyField", () => {
  it("waits for a password input to attach inside the live dialog", async () => {
    const waitFor = vi.fn(async () => {});
    const first = vi.fn(() => ({ waitFor }));
    const locator = vi.fn(() => ({ first }));
    await waitForModelProviderSheetKeyField({ locator });
    expect(locator).toHaveBeenCalledExactlyOnceWith('input[type="password"]');
    expect(first).toHaveBeenCalledExactlyOnceWith();
    expect(waitFor).toHaveBeenCalledExactlyOnceWith({
      state: "attached",
      timeout: 15_000,
    });
  });
});
