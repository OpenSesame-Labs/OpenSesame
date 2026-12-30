import { describe, expect, it } from "vitest";
import {
  OAUTH2_PROXY_PINNED_VERSION,
  oauth2ProxyConfig,
  oauth2ProxyDiscoveryGaps,
} from "./oauth2-proxy-recipe.js";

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
