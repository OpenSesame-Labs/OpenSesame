import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  factorCatalogRows,
  renderModule,
} from "../../scripts/emit-connector-catalog.mjs";
import { modelApiOf } from "./ai-model-provider.js";
import { CAPABILITIES } from "./capabilities.js";
import { byoProvidersFirst } from "./catalog-provider.js";
import {
  CATALOG_ALIASES,
  CATALOG_ROW_JSON,
} from "./connector-catalog.generated.js";
import {
  CATALOG_REVISION,
  canonicalProviderId,
  catalogField,
  catalogProvenanceUrl,
  catalogProvider,
  catalogProviders,
} from "./connector-catalog.js";
import {
  BUNDLED_REVISION,
  bundledProviders,
  decodeEmbeddedProviders,
  getBundledProviders,
} from "./embedded-catalog.js";
import { FIELDS } from "./embedded-catalog-data.js";
import { GIT_BACKUP_PROVIDER_IDS } from "./git-backup-forges.js";
import { SECRET_BACKEND_PRESETS } from "./secret-backends/presets.generated.js";
import { WALLET_ISSUER_IDS } from "./wallet-issuers.js";

const here = dirname(fileURLToPath(import.meta.url));
const view = JSON.parse(
  readFileSync(
    join(here, "../../../../spec/connectors/catalog.view.json"),
    "utf8",
  ),
);

const localBackends = [
  "byo-secret-backend",
  "local-vault",
  "browser-credentials",
];
const noEgress = { scheme: "none", authorities: [], pathPrefixes: [] };
const forges = ["gitlab", "bitbucket", "codeberg", "origin"];
const bundledIds = () => getBundledProviders().map(({ id }) => id);

function unknown(ids: Iterable<string>): string[] {
  return [...ids].filter((id) => canonicalProviderId(id) === undefined);
}

describe("the one integration catalog", () => {
  it("embeds exactly the Host API's view of spec/connectors/catalog.json", () => {
    // Compared as data: the checked-in module is Biome-formatted.
    const rendered = renderModule();
    expect(CATALOG_REVISION).toBe(view.revision);
    expect(CATALOG_ROW_JSON.map((row) => JSON.parse(row))).toEqual(
      view.providers.map(
        ({ aliases: _aliases, ...row }: { aliases: string[] }) => row,
      ),
    );
    for (const [alias, id] of Object.entries(CATALOG_ALIASES)) {
      expect(rendered).toContain(
        `${JSON.stringify(alias)}: ${JSON.stringify(id)}`,
      );
    }
    expect(Object.keys(CATALOG_ALIASES)).toHaveLength(
      view.providers.flatMap((row: { aliases: string[] }) => row.aliases)
        .length,
    );
  });

  it("resolves an alias to the row it names", () => {
    expect(canonicalProviderId("aws-secrets-manager")).toBe("aws");
    expect(catalogProvider("aws-secrets-manager")?.displayName).toBe(
      catalogProvider("aws")?.displayName,
    );
    expect(canonicalProviderId("not-an-integration")).toBeUndefined();
    expect(catalogProviders().length).toBe(view.providers.length);
  });

  it("every provider this app lists is a catalog row", () => {
    expect(unknown(bundledIds())).toEqual([]);
    expect(unknown(CAPABILITIES.flatMap((c) => c.connectorIds))).toEqual([]);
    expect(unknown(WALLET_ISSUER_IDS)).toEqual([]);
    expect(unknown(GIT_BACKUP_PROVIDER_IDS)).toEqual([]);
  });

  it("bundles every shared secret backend preset through its canonical catalog row", () => {
    const canonical = new Set(bundledIds().map(canonicalProviderId));
    for (const preset of SECRET_BACKEND_PRESETS) {
      const row = catalogProvider(preset.providerId);
      expect(row, preset.providerId).toBeDefined();
      expect(row?.displayName, preset.providerId).toBe(preset.label);
      expect(["password_managers", "cloud_secret_storage"]).toContain(
        row?.category,
      );
      expect(canonical.has(preset.providerId), preset.providerId).toBe(true);
    }
    expect(catalogProviders()).toHaveLength(199);
  });

  it("keeps native Host credential fields separate from browser secret backend configuration", () => {
    const vaultFields = [
      "session_token",
      "server_url",
      "organization_id",
      "collection_id",
    ];
    const hostFields = {
      "1password": ["service_account_token", "account", "vault"],
      bitwarden: vaultFields,
      vaultwarden: vaultFields,
      "proton-pass": ["agent_token", "vault"],
      passwordstate: ["base_url", "api_key", "password_list_id"],
      infisical: ["token", "host", "project_id", "environment"],
      "bitwarden-sm": [
        "access_token",
        "organization_id",
        "project_id",
        "server_url",
      ],
    };
    for (const [id, fields] of Object.entries(hostFields)) {
      const row = catalogProvider(id);
      expect(
        row?.configurationFields?.map((entry) => entry.name),
        id,
      ).toEqual(fields);
      expect(row?.operations, id).toEqual(["secret.configure"]);
    }
    for (const id of localBackends) {
      const row = catalogProvider(id);
      expect(row?.category).toBe("password_managers");
      expect(row?.egress).toEqual(noEgress);
      expect(row?.operations).toEqual(["secret.configure"]);
    }
  });

  it("offers BYO AI without granting a static host or a delegated model protocol", () => {
    const row = catalogProvider("byo-ai");
    expect(row?.category).toBe("ai_model_provider");
    expect(row?.authKind).toBe("configuration");
    expect(row?.modelApi).toEqual({ protocol: "rest_json" });
    expect(row?.egress).toEqual(noEgress);
    expect(
      row?.configurationFields?.map(({ name, secret, required }) => [
        name,
        secret,
        required,
      ]),
    ).toEqual([
      ["family", false, true],
      ["base_url", false, true],
      ["model", false, true],
      ["authentication", false, true],
      ["api_key", true, false],
    ]);
    expect(bundledIds()).toContain("byo-ai");
  });

  it("takes each listed row's data from the catalog", () => {
    for (const provider of getBundledProviders()) {
      const row = catalogProvider(provider.id);
      expect(provider.displayName, provider.id).toBe(row?.displayName);
      expect(provider.category, provider.id).toBe(row?.category);
      expect(provider.operations, provider.id).toEqual(row?.operations);
      expect(provider.egress, provider.id).toEqual(row?.egress);
    }
  });

  it("keeps its own field sets only where it already did", () => {
    // A known divergence from the one definition: this list may only shrink.
    const exceptions = [
      ["age", "aws-kms", "gcp-kms", "keychain", "plain"],
      ["apple-wallet", "google-wallet", "samsung-wallet"],
      ["bitwarden", "bitwarden-secrets-manager", "keepass", "password-store"],
      ["tailscale"],
    ];
    expect([...FIELDS.keys()].sort()).toEqual(exceptions.flat().sort());
  });
});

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

it("factoring reconstructs every provider field and does not replace differing or absent defaults", () => {
  const common = { configured: false, callback_url: null, scopes: [] };
  const rows = [
    { ...common, id: "one", supports_refresh: true },
    { ...common, id: "two", supports_refresh: false },
    { ...common, id: "three", secret: "public-placeholder" },
  ];
  const factored = factorCatalogRows(rows);
  expect(factored.common).toEqual(common);
  const restored = factored.rows.map((row) =>
    JSON.parse(JSON.stringify({ ...factored.common, ...row })),
  );
  expect(restored).toEqual(rows);
  expect(restored[2]).not.toHaveProperty("supports_refresh");
});
it("empty catalogs retain no defaults or invented rows", () => {
  expect(factorCatalogRows([])).toEqual({ common: {}, rows: [] });
});

describe("embedded connector catalog", () => {
  it("contains every Fnox, LLM, identity and browser secret backend provider once", () => {
    const ids = bundledProviders.map((provider) => provider.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toHaveLength(151);
    const groups = [
      ["webcrypto", "aws-kms", "gcp-kms", "azure-key-vault-secrets"],
      ["bitwarden", ...localBackends],
      ["github", ...forges, "vercel", "linear", "tailscale"],
      ["google-wallet", "apple-wallet", "samsung-wallet"],
      ["privacy", "lithic", "marqeta", "stripe-issuing", "stripe-vault"],
      ["byo-ai", "anthropic", "openai", "azure-openai"],
      ["aws-bedrock", "openrouter", "huggingface"],
      ["byo-identity", "supabase", "neon-auth", "clerk", "okta"],
      ["better-auth", "workos", "auth0"],
      // What a browser can be a client of with the person's own key (ADR 0198).
      ["letsencrypt", "aws-sts", "gcp-iam"],
      // Image and video models Add a connection offers (catalog rows).
      ["fal-ai", "higgsfield"],
    ];
    for (const id of groups.flat()) expect(ids).toContain(id);
    // A browser cannot enroll these as a vault key protector (ADR 0152).
    expect(ids).not.toContain("yubikey");
    expect(ids).not.toContain("azure-key-vault-keys");
  });

  it("prepends forge-agnostic git under backup/recovery", () => {
    expect(getBundledProviders()[0]).toMatchObject({
      id: "git",
      category: "backup_recovery",
      authKind: "configuration",
    });
    const ids = bundledIds();
    for (const forge of forges) expect(ids).toContain(forge);
  });

  it("keeps identity fallback authority aligned with the Host catalog", () => {
    const bundled = (id: string) =>
      bundledProviders.find((row) => row.id === id);
    for (const id of ["better-auth", "auth0"]) {
      expect(bundled(id)?.operations, id).toEqual(["identity.configure"]);
    }
    const workos = bundled("workos");
    expect(workos?.operations).toEqual([
      "user.read",
      "organization.read",
      "directory.read",
    ]);
    const github = bundled("github");
    expect(github?.displayName).toBe("GitHub");
    expect(github?.operations).toEqual(
      expect.arrayContaining(["repository.read", "contents.write", "git.push"]),
    );
    expect(bundled("webcrypto")?.category).toBe("encryption");
    expect(workos?.egress).toEqual({
      scheme: "https",
      authorities: ["api.workos.com"],
      pathPrefixes: [],
    });
  });

  it("rejects a valid catalog cached before the bundled revision existed", () => {
    expect(
      decodeEmbeddedProviders(JSON.stringify(bundledProviders)),
    ).toBeNull();
    const cached = (revision: string) =>
      decodeEmbeddedProviders(
        JSON.stringify({ revision, providers: bundledProviders }),
      );
    expect(cached("2026-09-21.2")).toBeNull();
    expect(cached(BUNDLED_REVISION)).toEqual(bundledProviders);
  });

  it("ships a non-empty marketplace catalog (not only auto-configurables)", () => {
    const marketplace = bundledProviders.filter(
      (provider) => !provider.autoConfigurable,
    );
    expect(marketplace.length).toBeGreaterThan(20);
  });
});

describe("fido2 is not a catalog connector", () => {
  it("omits fido2 from bundledProviders", () => {
    expect(bundledProviders.map(({ id }) => id)).not.toContain("fido2");
  });
});

const byId = new Map(
  getBundledProviders().map((provider) => [provider.id, provider]),
);

function pick(...ids: string[]) {
  return ids.map((id) => {
    const provider = byId.get(id);
    if (!provider) throw new Error(`Missing bundled provider: ${id}`);
    return provider;
  });
}

const partners = ["openai", "anthropic", "supabase"];

it("puts BYO providers first while preserving partner order and the input", () => {
  const input = pick(
    "openai",
    "byo-identity",
    "anthropic",
    "byo-ai",
    "supabase",
  );
  const original = [...input];
  const ids = byoProvidersFirst(input).map(({ id }) => id);
  expect(ids).toEqual(["byo-identity", "byo-ai", ...partners]);
  expect(input).toEqual(original);
});

it("leaves a list without BYO providers in its original order", () => {
  const input = pick(...partners);
  expect(byoProvidersFirst(input)).toEqual(input);
  expect(byoProvidersFirst([])).toEqual([]);
});
