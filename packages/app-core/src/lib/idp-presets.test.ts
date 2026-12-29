import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { IDENTITY_CONNECTION_PRESETS } from "./identity-connections-presets.js";
import {
  IDP_PRESETS,
  issuerFromUrl,
  presetFor,
  presetIssuer,
} from "./idp-presets.js";

function expectIssuer(
  type: Parameters<typeof presetIssuer>[0],
  issuer: string,
  ...inputs: [string, ...string[]]
) {
  for (const input of inputs) {
    expect(presetIssuer(type, input), input).toEqual({ ok: true, issuer });
  }
}

describe("idp presets", () => {
  it("lists every provider type the registry contract carries", () => {
    expect(IDP_PRESETS.map((preset) => preset.type)).toEqual([
      "workos",
      "okta",
      "auth0",
      "better-auth",
    ]);
    expect(presetFor("okta")?.label).toBe("Okta");
  });

  it("pins the WorkOS issuer to AuthKit, ignoring any input", () => {
    expectIssuer("workos", "https://api.workos.com", "", "anything");
  });

  it("builds the Okta issuer from a bare org domain", () => {
    const org = "dev-123456.okta.com";
    expectIssuer("okta", `https://${org}`, org, `https://${org}/`);
    const preview = "acme.oktapreview.com";
    expectIssuer("okta", `https://${preview}`, preview);
  });

  it("builds the Auth0 issuer from a tenant or custom domain", () => {
    const tenant = "acme.auth0.com";
    expectIssuer("auth0", `https://${tenant}`, tenant, `https://${tenant}/`);
    expectIssuer("auth0", "https://login.acme.com", "login.acme.com/path");
  });

  it("normalizes the Better Auth deployment URL, trailing slashes off", () => {
    const url = "https://auth.acme.com";
    expectIssuer("better-auth", url, `${url}/`, url);
  });

  it("allows http for Better Auth only on loopback", () => {
    const local = "http://localhost:3000";
    const ip = "http://127.0.0.1:3000";
    expectIssuer("better-auth", local, `${local}/`);
    expectIssuer("better-auth", ip, ip);
    expect(presetIssuer("better-auth", "http://auth.acme.com").ok).toBe(false);
  });

  it.each([
    [
      "rejects Okta inputs that are not Okta domains",
      "okta",
      ["", "example.com", "okta.com.evil.dev", "not a domain"],
    ],
    [
      "rejects Auth0 inputs that are not domain-shaped",
      "auth0",
      ["", "localhost", "not a domain", "https://"],
    ],
    [
      "rejects Better Auth inputs that are not URLs",
      "better-auth",
      ["", "auth.acme.com", "not a url"],
    ],
  ] as const)("%s", (_, provider, inputs) => {
    for (const input of inputs) {
      expect(presetIssuer(provider, input).ok, input).toBe(false);
    }
  });
});

describe("issuerFromUrl", () => {
  it("takes the URL as entered, minus trailing slashes", () => {
    expect(issuerFromUrl("https://idp.acme.com/")).toEqual({
      ok: true,
      issuer: "https://idp.acme.com",
    });
  });

  it("allows http only on loopback", () => {
    expect(issuerFromUrl("http://localhost:8080")).toEqual({
      ok: true,
      issuer: "http://localhost:8080",
    });
    expect(issuerFromUrl("http://idp.acme.com")).toEqual({
      ok: false,
      error: "https is required, except on localhost for local dev.",
    });
  });

  it("carries the caller's wording for a malformed URL", () => {
    expect(issuerFromUrl("not a url")).toEqual({
      ok: false,
      error: "Use the issuer's base URL, like https://idp.acme.com.",
    });
    expect(issuerFromUrl("not a url", "Use the deployment URL.")).toEqual({
      ok: false,
      error: "Use the deployment URL.",
    });
  });
});

it("every partner experience uses the generated shared protocol definition", () => {
  const source = JSON.parse(
    readFileSync(
      new URL(
        "../../../../spec/connectors/identity-presets.json",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  expect(IDENTITY_CONNECTION_PRESETS).toEqual(source.providers);
  expect(
    new Set(IDENTITY_CONNECTION_PRESETS.map((preset) => preset.id)).size,
  ).toBe(IDENTITY_CONNECTION_PRESETS.length);
});
