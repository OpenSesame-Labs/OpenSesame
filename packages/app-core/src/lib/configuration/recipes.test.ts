import { describe, expect, it } from "vitest";
import {
  OAUTH2_PROXY_PINNED_VERSION,
  oauth2ProxyConfig,
  oauth2ProxyDiscoveryGaps,
} from "./oauth2-proxy-recipe.js";
import { applyBoundRecipe, exportRecipe, importRecipe } from "./recipes.js";

describe("recipes", () => {
  function applicationRecipe(...ids: string[]) {
    return exportRecipe({
      name: "payroll",
      resources: ids.map((logicalId) => ({
        kind: "local_application",
        logicalId,
        body: {
          redirectUris: [`https://${logicalId}.example/cb`],
          scopes: ["openid"],
        },
      })),
    });
  }

  it("strips secrets and owner records from exported semantics", () => {
    const recipe = exportRecipe({
      name: "payroll",
      resources: [
        {
          kind: "local_application",
          logicalId: "payroll",
          body: {
            redirectUris: ["https://payroll.example/cb"],
            clientSecret: "live-secret",
            ownerPrincipalId: "user-1",
            note: "secret: live-secret",
          },
        },
      ],
    });
    const body = recipe.resources[0]?.body ?? {};
    expect(body.clientSecret).toBeUndefined();
    expect(body.ownerPrincipalId).toBeUndefined();
    expect(body.note).toBeUndefined();
    expect(JSON.stringify(recipe)).not.toContain("live-secret");
    expect(body.redirectUris).toEqual(["https://payroll.example/cb"]);
    expect(recipe.omissions.length).toBeGreaterThan(0);
  });

  it("requires explicit organization binding and does not duplicate on inspect", () => {
    const recipe = applicationRecipe("payroll");
    expect(importRecipe(recipe, {}).ok).toBe(false);
    expect(
      importRecipe(
        {
          ...recipe,
          resources: [
            {
              kind: "local_application",
              logicalId: "payroll",
              body: { clientSecret: "still-live" },
            },
          ],
        },
        { organization: "org-b" },
      ).ok,
    ).toBe(false);
    const first = importRecipe(recipe, { organization: "org-b" });
    const second = importRecipe(recipe, { organization: "org-b" });
    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    if (first.ok && second.ok) {
      expect(first.bound.resources[0]?.logicalId).toBe(
        second.bound.resources[0]?.logicalId,
      );
    }
  });

  it("strips authority material nested inside arrays on export", () => {
    const recipe = exportRecipe({
      name: "payroll",
      resources: [
        {
          kind: "local_application",
          logicalId: "payroll",
          body: {
            items: [{ clientSecret: "nested-secret", label: "keep" }],
            nested: { list: [[{ accessToken: "deep-token" }]] },
          },
        },
      ],
    });
    const serialized = JSON.stringify(recipe);
    expect(serialized).not.toContain("nested-secret");
    expect(serialized).not.toContain("deep-token");
    expect(serialized).toContain("keep");
  });

  it("rejects authority material nested in arrays and broadened key names on import", () => {
    const clean = exportRecipe({
      name: "payroll",
      resources: [
        {
          kind: "local_application",
          logicalId: "payroll",
          body: {
            redirectUris: ["https://payroll.example/cb"],
            scopes: ["openid"],
          },
        },
      ],
    });
    for (const body of [
      { items: [{ clientSecret: "leaked" }] },
      { items: [[{ idToken: "leaked" }]] },
      { config: { apiKey: "leaked" } },
      { config: { private_key: "leaked" } },
      { credential: "leaked" },
      { sessionToken: "leaked" },
    ]) {
      expect(
        importRecipe(
          {
            ...clean,
            resources: [
              { kind: "local_application", logicalId: "payroll", body },
            ],
          },
          { organization: "org-b" },
        ).ok,
      ).toBe(false);
    }
  });

  it("returns ok:false for a malformed manifest instead of throwing", () => {
    const malformed = [
      JSON.parse('{"schema":"opensesame.recipe.v1"}'),
      { schema: "opensesame.recipe.v1", requiredInputs: [], resources: {} },
      {
        schema: "opensesame.recipe.v1",
        requiredInputs: [],
        resources: [{ kind: 7, logicalId: "a", body: {} }],
      },
      {
        schema: "opensesame.recipe.v1",
        requiredInputs: [],
        resources: [{ kind: "prefs", logicalId: "a", body: "nope" }],
      },
    ];
    for (const manifest of malformed) {
      /* SAFETY: the fixture is deliberately malformed; importRecipe's runtime parser must refuse what the RecipeManifest contract forbids. */
      expect(
        importRecipe(manifest as never, { organization: "org-b" }),
      ).toEqual({ ok: false, message: "Malformed recipe manifest." });
    }
  });

  it("surfaces adapter failures with partial-application detail", async () => {
    const recipe = applicationRecipe("first", "second");
    const bound = importRecipe(recipe, { organization: "org-b" });
    expect(bound.ok).toBe(true);
    if (!bound.ok) return;
    const port = {
      applyLocalApplication: async (input: { logicalId: string }) => {
        if (input.logicalId === "second") {
          throw new Error("revision conflict");
        }
      },
    };
    const result = await applyBoundRecipe(
      bound.bound,
      { organization: "org-b" },
      port,
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.message).toContain("revision conflict");
    expect(result.message).toContain("Partial application: first");
  });

  it("applies through configureLocalApplication and is idempotent by applicationId", async () => {
    const calls: string[] = [];
    const recipe = applicationRecipe("payroll");
    const bound = importRecipe(recipe, { organization: "org-b" });
    expect(bound.ok).toBe(true);
    if (!bound.ok) return;
    const port = {
      applyLocalApplication: async (input: {
        logicalId: string;
        organizationId: string;
        redirectUris: string[];
        scopes: string[];
      }) => {
        calls.push(`${input.organizationId}:${input.logicalId}`);
      },
    };
    const first = await applyBoundRecipe(
      bound.bound,
      { organization: "org-b" },
      port,
    );
    const second = await applyBoundRecipe(
      bound.bound,
      { organization: "org-b" },
      port,
    );
    expect(first.ok && second.ok).toBe(true);
    expect(calls).toEqual(["org-b:payroll", "org-b:payroll"]);
  });
});

const DISCOVERY = {
  issuer: "https://id.example",
  authorization_endpoint: "https://id.example/auth",
  token_endpoint: "https://id.example/token",
  jwks_uri: "https://id.example/jwks",
  userinfo_endpoint: "https://id.example/me",
  code_challenge_methods_supported: ["S256"],
};

function config(changes: Partial<Parameters<typeof oauth2ProxyConfig>[0]>) {
  return oauth2ProxyConfig({
    discovery: DISCOVERY,
    clientId: "app",
    redirectUrl: "https://app.example/cb",
    ...changes,
  });
}

describe("oauth2-proxy recipe", () => {
  it("emits a public PKCE config with the pinned version and no secret", () => {
    const cfg = config({
      clientId: "origin:https://app.example",
      redirectUrl: "https://app.example/oauth2/callback",
    });
    expect(cfg).toContain(OAUTH2_PROXY_PINNED_VERSION);
    expect(cfg).toContain('provider = "oidc"');
    expect(cfg).not.toMatch(/client_secret/i);
    expect(oauth2ProxyDiscoveryGaps(DISCOVERY)).toEqual([]);
  });

  it("refuses incomplete discovery and missing PKCE S256", () => {
    const missing = { ...DISCOVERY, userinfo_endpoint: "" };
    expect(oauth2ProxyDiscoveryGaps(missing)).toEqual(["userinfo_endpoint"]);
    const discovery = {
      ...DISCOVERY,
      code_challenge_methods_supported: ["plain"],
    };
    expect(() => config({ discovery })).toThrow(/S256/);
  });

  it("rejects values that would inject config directives", () => {
    for (const input of [
      {
        discovery: {
          ...DISCOVERY,
          issuer:
            'https://id.example"\ninsecure_oidc_allow_unverified_email = true',
        },
      },
      { clientId: 'app"\nskip_provider_button = false' },
      { redirectUrl: 'https://app.example/cb"\r\nset_cookie = false' },
      { emailDomains: ['example.com"\ninsecure = true'] },
    ]) {
      expect(() => config(input)).toThrow(
        /quotes, backslashes, or line breaks/,
      );
    }
  });

  it("requires https URLs, allowing loopback http for dev", () => {
    expect(() =>
      config({ discovery: { ...DISCOVERY, issuer: "http://id.example" } }),
    ).toThrow(/https/);
    expect(() => config({ redirectUrl: "http://app.example/cb" })).toThrow(
      /https/,
    );
    expect(() => config({ redirectUrl: "not a url" })).toThrow(/absolute URL/);
    const dev = config({
      discovery: { ...DISCOVERY, issuer: "http://127.0.0.1:8788" },
      redirectUrl: "http://localhost:4180/oauth2/callback",
    });
    expect(dev).toContain('oidc_issuer_url = "http://127.0.0.1:8788"');
  });

  it("rejects clientIds and email domains outside their allowlists", () => {
    expect(() => config({ clientId: "app name;comment" })).toThrow(/allowlist/);
    expect(() =>
      config({ emailDomains: ["example.com,other.example"] }),
    ).toThrow(/not a valid domain/);
    const cfg = config({ emailDomains: ["example.com", "sub.example.co"] });
    expect(cfg).toContain('email_domains = "example.com,sub.example.co"');
  });
});
