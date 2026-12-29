import { describe, expect, it } from "vitest";
import { byoProvidersFirst } from "./catalog-provider.js";
import {
  BUNDLED_REVISION,
  bundledProviders,
  decodeEmbeddedProviders,
  getBundledProviders,
} from "./embedded-catalog.js";

describe("embedded connector catalog", () => {
  it("contains every Fnox, LLM, identity and browser secret backend provider once", () => {
    const ids = bundledProviders.map((provider) => provider.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toHaveLength(151);
    for (const id of [
      "webcrypto",
      "aws-kms",
      "gcp-kms",
      "azure-key-vault-secrets",
      "bitwarden",
      "byo-secret-backend",
      "local-vault",
      "browser-credentials",
      "github",
      "gitlab",
      "bitbucket",
      "codeberg",
      "origin",
      "vercel",
      "linear",
      "tailscale",
      "google-wallet",
      "apple-wallet",
      "samsung-wallet",
      "privacy",
      "lithic",
      "marqeta",
      "stripe-issuing",
      "stripe-vault",
      "byo-ai",
      "anthropic",
      "openai",
      "azure-openai",
      "aws-bedrock",
      "openrouter",
      "huggingface",
      "byo-identity",
      "supabase",
      "neon-auth",
      "clerk",
      "okta",
      "better-auth",
      "workos",
      "auth0",
      // What a browser can be a client of with the person's own key (ADR 0198).
      "letsencrypt",
      "aws-sts",
      "gcp-iam",
      // Image and video models Add a connection offers (catalog rows).
      "fal-ai",
      "higgsfield",
    ]) {
      expect(ids).toContain(id);
    }
    // A browser cannot enroll these as a vault key protector (ADR 0152).
    expect(ids).not.toContain("yubikey");
    expect(ids).not.toContain("azure-key-vault-keys");
  });

  it("prepends forge-agnostic git under backup/recovery", () => {
    const providers = getBundledProviders();
    expect(providers[0]).toMatchObject({
      id: "git",
      category: "backup_recovery",
      authKind: "configuration",
    });
    const ids = providers.map(({ id }) => id);
    for (const forge of ["gitlab", "bitbucket", "codeberg", "origin"]) {
      expect(ids).toContain(forge);
    }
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
    expect(bundledProviders.some((provider) => provider.id === "fido2")).toBe(
      false,
    );
  });
});

const byId = new Map(
  getBundledProviders().map((provider) => [provider.id, provider]),
);

function pick(ids: readonly string[]) {
  return ids.map((id) => {
    const provider = byId.get(id);
    if (!provider) throw new Error(`Missing bundled provider: ${id}`);
    return provider;
  });
}

const partners = ["openai", "anthropic", "supabase"];

it("puts BYO providers first while preserving partner order and the input", () => {
  const input = pick([
    "openai",
    "byo-identity",
    "anthropic",
    "byo-ai",
    "supabase",
  ]);
  const original = [...input];
  const ordered = byoProvidersFirst(input);
  expect(ordered.map(({ id }) => id)).toEqual([
    "byo-identity",
    "byo-ai",
    ...partners,
  ]);
  expect(input).toEqual(original);
});

it("leaves a list without BYO providers in its original order", () => {
  const input = pick(partners);
  expect(byoProvidersFirst(input)).toEqual(input);
  expect(byoProvidersFirst([])).toEqual([]);
});
