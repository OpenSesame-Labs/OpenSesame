import type { Provider } from "@opensesame/app-core/lib/connections.js";
import { canonicalProviderId } from "@opensesame/app-core/lib/connector-catalog.js";
import { getBundledProviders } from "@opensesame/app-core/lib/embedded-catalog.js";
import { INTEGRATION_AI_LABS } from "@opensesame/app-core/lib/integration-ai-labs.js";
import { mergeVercelCatalog } from "@opensesame/app-core/lib/vercel-connect-catalog.js";
import { connectionRouteProvider } from "@opensesame/app-core/sections/connections/provider-route.js";
import { describe, expect, it } from "vitest";
import { pageTreeLeaves } from "../../lib/page-to-tree.js";
import {
  API_FAMILIES,
  apiFamilyFor,
  apiFamilyOptions,
} from "./catalog-families.js";
import {
  catalogAuthMethods,
  catalogTags,
  curatedCatalogProviders,
  matchesCatalog,
} from "./catalog-selection.js";
import {
  catalogPageItems,
  connectionsPageIndex,
  connectionsPageSources,
  connectionsPageTree,
  featureBindingSections,
} from "./page-tree.js";

const bundled = () => mergeVercelCatalog(getBundledProviders());
const providers = curatedCatalogProviders(bundled());
const treeProviders = bundled();

// Both the page tree and curated catalog check these IDs.
const sharedProviderIds = [
  ["linear", "microsoft", "asana", "google", "notion", "granola"],
  ["slack", "discord"],
  ["snowflake", "box", "clickhouse"],
  ["github", "vercel"],
  ["salesforce", "attio", "stripe", "zomato"],
].flat();
const sharedRetiredLabs = [
  "cohere",
  "deepgram",
  "mistral",
  "photon",
  "replicate",
  "stability",
  "together",
  "zai",
];

const byId = new Map(providers.map((provider) => [provider.id, provider]));

describe("the curated Connections list", () => {
  it("keeps the requested managed, productivity, communication, storage and CRM providers", () => {
    const ids = new Set(byId.keys());
    const additionalIds = [
      ["calendly", "canva", "clickup", "docusign", "figma", "miro", "monday"],
      ["make", "n8n", "zapier"],
      ["microsoft-teams", "twilio", "zoom"],
      ["linkedin", "reddit", "spotify", "x"],
      ["intuit-mailchimp", "resend", "sendgrid"],
      ["convex", "dropbox", "neon", "pinecone", "planetscale"],
      ["clay", "hubspot", "lemma", "paypal", "shopify"],
      ["gitlab", "bitbucket", "codeberg", "origin"],
    ].flat();
    for (const id of [...sharedProviderIds, ...additionalIds])
      expect(ids, id).toContain(id);
    for (const retired of [
      ...sharedRetiredLabs,
      "assemblyai",
      "minimax",
      "moonshotai",
      "xiaomi",
    ])
      expect(ids, retired).not.toContain(retired);
    expect(ids).not.toContain("linq");
    expect(ids).not.toContain("whoop");
    expect(ids).not.toContain("password-store");
    expect(ids).not.toContain("github-app");
  });

  it("does not alias providers whose canonical ID is undefined", () => {
    const options = apiFamilyOptions(providers, apiFamilyFor("m365"));
    expect(options.length).toBeGreaterThan(0);
    expect(options.map((option) => option.label)).not.toContain("Adobe");
  });

  it("shows one family tile and hides its member APIs", () => {
    const grouped = curatedCatalogProviders(bundled(), {
      includeFeatured: true,
      includeFamilies: true,
    });
    const ids = grouped.map((provider) => provider.id);
    const hiddenIdsByTile = {
      microsoft: ["m365", "microsoft-teams"],
      vercel: ["vercel-ai-gateway"],
      cloudflare: ["cloudflare-workers-ai"],
      google: ["google-drive"],
      "azure-sm": ["azure-kms"],
      aws: ["aws-kms"],
      gcp: ["gcp-kms"],
    };
    for (const [tile, hidden] of Object.entries(hiddenIdsByTile)) {
      expect(ids, tile).toContain(tile);
      for (const id of hidden) expect(ids, id).not.toContain(id);
    }
    const azure = grouped.find((provider) => provider.id === "azure-sm");
    expect(azure?.category).toBe("cloud_secret_storage");
    const withoutAzure = curatedCatalogProviders(
      bundled().filter(
        (provider) => canonicalProviderId(provider.id) !== "azure-sm",
      ),
      { includeFeatured: true, includeFamilies: true },
    );
    expect(
      withoutAzure.find((provider) => provider.id === "azure-sm")?.category,
    ).toBe("encryption");
    expect(grouped.find((provider) => provider.id === "aws")?.displayName).toBe(
      "AWS",
    );
    expect(azure?.displayName).toBe("Azure");
  });

  it("offers the featured additions in Add a connection", () => {
    const featured = curatedCatalogProviders(bundled(), {
      includeFeatured: true,
    }).map((provider) => provider.id);
    for (const id of [
      "obsidian",
      "google-drive",
      "m365",
      "polar",
      "higgsfield",
      "fal-ai",
    ])
      expect(featured, id).toContain(id);
  });

  it("keeps only the non-retired AI labs from Settings › Integrations", () => {
    const allowed = new Set<string>(INTEGRATION_AI_LABS.map((lab) => lab.id));
    const ai = providers.filter(
      (provider) => provider.category === "ai_model_provider",
    );
    expect(ai.length).toBeGreaterThan(0);
    expect(ai.every((provider) => allowed.has(provider.id))).toBe(true);
    expect(ai.map((provider) => provider.id)).not.toContain("baseten");
    expect(ai.map((provider) => provider.id)).toEqual(
      expect.arrayContaining(["openai", "anthropic"]),
    );
  });

  it("puts BYO AI first while partners stay alphabetical and the input is preserved", () => {
    const allById = new Map(
      bundled().map((provider) => [provider.id, provider]),
    );
    const input = ["vercel", "openai", "byo-ai", "asana", "anthropic"].map(
      (id) => {
        const provider = allById.get(id);
        if (!provider) throw new Error(`Missing bundled provider: ${id}`);
        return provider;
      },
    );
    const original = [...input];
    const ordered = curatedCatalogProviders(input);
    expect(ordered.map((provider) => provider.id)).toEqual([
      "byo-ai",
      "anthropic",
      "asana",
      "openai",
      "vercel",
    ]);
    expect(input).toEqual(original);
    expect(
      ordered
        .filter((provider) => matchesCatalog(provider, "model provider"))
        .map((provider) => provider.id),
    ).toEqual(["byo-ai", "anthropic", "openai"]);
  });

  it("never admits an AI provider outside the Settings list", () => {
    const fake = {
      ...providers[0],
      id: "outside-ai",
      displayName: "Outside AI",
      category: "ai_model_provider" as const,
      autoConfigurable: false,
    };
    expect(curatedCatalogProviders([fake])).toEqual([]);
  });

  it("keeps canonical family aliases as one catalog row with its category", () => {
    const catalog = bundled();
    const grouped = curatedCatalogProviders(catalog, {
      includeFeatured: true,
      includeFamilies: true,
    });
    for (const family of API_FAMILIES) {
      const original = catalog.find(
        (provider) => canonicalProviderId(provider.id) === family.id,
      );
      if (!original) continue;
      const tiles = grouped.filter((provider) => provider.id === family.id);
      expect(tiles, family.id).toHaveLength(1);
      expect(tiles[0]?.category, family.id).toBe(original.category);
      expect(tiles[0]?.egress, family.id).toEqual(original.egress);
    }
  });

  it("keeps every provider family complete, including Azure", () => {
    for (const family of API_FAMILIES) {
      expect(apiFamilyFor(family.id)?.id, family.id).toBe(family.id);
      expect(family.members.length, family.id).toBeGreaterThan(1);
    }
    const catalog = bundled();
    const azure = apiFamilyFor("azure-sm");
    expect(azure?.members).toEqual(["azure-sm", "azure-ac", "azure-openai"]);
    for (const member of azure?.members ?? []) {
      const routed = connectionRouteProvider(catalog, member);
      expect(canonicalProviderId(routed?.id ?? ""), member).toBe(member);
      expect(apiFamilyFor(routed?.id ?? "")?.id, member).toBe(azure?.id);
    }
  });

  it("labels each card with supported auth methods, not internal tags", () => {
    const openai = byId.get("openai");
    const github = byId.get("github");
    if (!openai || !github) throw new Error("Expected curated providers");
    expect(catalogAuthMethods(openai)).toContain("API key");
    expect(catalogAuthMethods(github).length).toBeGreaterThan(0);
    expect(catalogAuthMethods(openai)).not.toContain("Managed");
  });

  it("tags former headers and searches them", () => {
    const linear = byId.get("linear");
    const openai = byId.get("openai");
    const github = byId.get("github");
    const stripe = byId.get("stripe");
    if (!linear || !openai || !github || !stripe)
      throw new Error("Expected curated providers");
    expect(catalogTags(linear)).toEqual(
      expect.arrayContaining(["Managed", "Productivity"]),
    );
    expect(catalogTags(openai)).toContain("AI");
    expect(catalogTags(github)).toEqual(
      expect.arrayContaining(["Developer tools", "Backup/recovery"]),
    );
    expect(catalogTags(stripe)).toContain("CRM");
    expect(matchesCatalog(linear, "managed")).toBe(true);
    expect(matchesCatalog(openai, "model provider")).toBe(true);
    expect(matchesCatalog(github, "backup")).toBe(true);
    expect(matchesCatalog(stripe, "crm")).toBe(true);
  });
});

function provider(
  id: string,
  displayName: string,
  category: Provider["category"],
): Provider {
  const template = treeProviders[0];
  if (!template) throw new Error("Bundled catalog must not be empty");
  return { ...template, id, displayName, category, autoConfigurable: false };
}

describe("connections page tree", () => {
  it("puts the curated connector set in one flat list", () => {
    const items = catalogPageItems(treeProviders);
    const ids = items.map((item) => item.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(
      expect.arrayContaining(["byo-ai", "openai", ...sharedProviderIds]),
    );
    expect(ids[0]).toBe("byo-ai");
    for (const id of [...sharedRetiredLabs, "linq", "whoop", "auth0"])
      expect(ids).not.toContain(id);
  });

  it("searches tags as well as names", () => {
    const search = (query: string) =>
      catalogPageItems(treeProviders, query).map((item) => item.id);
    const managed = search("managed");
    expect(managed).toEqual(expect.arrayContaining(["linear", "slack"]));
    expect(managed).not.toContain("openai");

    const backup = search("backup");
    expect(backup).toEqual(
      expect.arrayContaining(["github", "gitlab", "bitbucket", "codeberg"]),
    );

    const models = search("model provider");
    expect(models).toEqual(expect.arrayContaining(["openai", "anthropic"]));
  });

  it("keeps feature bindings under Settings › Integrations", () => {
    const bindings = featureBindingSections([
      provider("auth0", "Auth0", "identity"),
      provider("github", "GitHub", "backup_recovery"),
      provider("linear", "Linear", "productivity"),
    ]);
    expect(bindings.map((group) => group.label)).toEqual([
      "Identity",
      "Backup/recovery",
    ]);
    expect(bindings[0]?.items?.map((item) => item.href)).toEqual([
      "/settings/connections/auth0",
    ]);
  });

  it("puts Needs attention and Connected before the flat catalog", () => {
    const tree = connectionsPageTree(treeProviders, []);
    expect(tree.map((node) => node.label)).toEqual([
      "Connected",
      "Add a connection",
    ]);
    const leaves = pageTreeLeaves(tree);
    expect(leaves.length).toBe(catalogPageItems(treeProviders).length);
    expect(leaves[0]?.href).toMatch(/^\/connections\//);
    expect(tree.find((node) => node.id === "catalog")?.children).toHaveLength(
      catalogPageItems(treeProviders).length,
    );
  });
});

it("keeps the lightweight panel index aligned with the full navigation tree", () => {
  const index = connectionsPageIndex(null);
  expect(index.map((entry) => entry.href)).toEqual(
    connectionsPageSources(treeProviders, []).map((entry) => entry.href),
  );
  expect(index.every((entry) => !("items" in entry))).toBe(true);
});
