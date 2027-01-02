import { describe, expect, it } from "vitest";
import { type Connection, ConnectionsError } from "../../lib/connections.js";
import {
  catalogProvider,
  catalogProviders,
} from "../../lib/connector-catalog.js";
import { docLink, isFnoxLink } from "../../lib/doc-link.js";
import {
  connectionRouteMatches,
  connectionRouteProvider,
} from "./provider-route.js";
import {
  connectorPath,
  errorText,
  formatWhen,
  relative,
  statusSentence,
} from "./shared.js";

function legacyStatus(overrides: Partial<Connection>) {
  return statusSentence({
    connectionId: "conn_1",
    connectionRef: "osc://acme/github/conn_1",
    logicalName: "github",
    displayName: "GitHub",
    providerId: "github",
    integrationId: null,
    status: "active",
    statusDetail: null,
    organizationId: "org_1",
    projectId: null,
    ownerKind: "user",
    shareability: "private",
    requestedScopes: [],
    grantedScopes: [],
    accountLabel: null,
    expiresAt: null,
    refreshable: true,
    lastRefreshedAt: null,
    maxInvokeLevel: 1,
    egress: { scheme: "https", authorities: [], pathPrefixes: [] },
    bindings: [],
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    ...overrides,
  });
}

describe("connectorPath", () => {
  it("encodes provider and connection ids", () => {
    expect(connectorPath("github")).toBe("/connections/github");
    expect(connectorPath("a b", "c/d")).toBe("/connections/a%20b/c%2Fd");
    const root = "/settings/connections";
    expect(connectorPath("github", undefined, root)).toBe(`${root}/github`);
    expect(connectorPath("github", "conn_1", root)).toBe(
      `${root}/github/conn_1`,
    );
  });
});

const canonicalId = "bitwarden-sm";
const aliasId = "bitwarden-secrets-manager";

function provider(id: string) {
  const row = catalogProvider(id);
  if (!row) throw new Error("Missing catalog fixture");
  return { ...row, id };
}

it("resolves the canonical secret backend deep link to the actual bundled alias without rewriting its id", () => {
  const alias = provider(aliasId);
  expect(connectionRouteProvider([alias], canonicalId)).toBe(alias);
  expect(alias.id).toBe(aliasId);
  expect(connectionRouteProvider([alias], alias.id)).toBe(alias);
});

it("prefers an exact provider id when canonical and alias rows both exist", () => {
  const canonical = provider(canonicalId);
  const alias = provider(aliasId);
  expect(connectionRouteProvider([alias, canonical], canonicalId)).toBe(
    canonical,
  );
  expect(connectionRouteProvider([canonical, alias], alias.id)).toBe(alias);
});

it("includes saved records under either spelling without matching unrelated or unknown providers", () => {
  expect(connectionRouteMatches(aliasId, canonicalId)).toBe(true);
  expect(connectionRouteMatches(canonicalId, aliasId)).toBe(true);
  expect(connectionRouteMatches("bitwarden", canonicalId)).toBe(false);
  expect(connectionRouteMatches("custom", "custom")).toBe(true);
  expect(connectionRouteMatches("custom", "missing")).toBe(false);
  expect(connectionRouteMatches("custom", undefined)).toBe(false);
});

it("does not guess a provider before the catalog loads or for an unknown route", () => {
  const alias = provider(aliasId);
  expect(connectionRouteProvider(null, canonicalId)).toBeNull();
  expect(connectionRouteProvider([alias], undefined)).toBeNull();
  expect(connectionRouteProvider([alias], "unknown-provider")).toBeNull();
});

describe("formatWhen", () => {
  it("dashes out a missing timestamp and passes garbage through", () => {
    expect(formatWhen(null)).toBe("—");
    expect(formatWhen("not-a-date")).toBe("not-a-date");
  });
});

describe("relative", () => {
  it("returns null for missing or invalid input", () => {
    expect(relative(null)).toBeNull();
    expect(relative("nope")).toBeNull();
  });

  it("describes a near-future horizon", () => {
    const soon = new Date(Date.now() + 10 * 60_000).toISOString();
    expect(relative(soon)).toMatch(/minute/);
  });
});

describe("errorText", () => {
  it("maps bad-credential exchange failures to plain advice", () => {
    const bad = new ConnectionsError(400, "exchange_failed", "Bad credentials");
    expect(errorText(bad)).toMatch(/classic PAT/);
  });

  it("never renders a Zod issue wall", () => {
    const zodish = Object.assign(new Error("boom"), { issues: [{}] });
    const text = errorText(zodish);
    expect(text).toBe("The response could not be read. Try Reload.");
    expect(text).not.toContain("boom");
    // Pages copy never names a Host (AGENTS.md §5, ADR 0128).
    expect(text).not.toMatch(/host/i);
  });

  it("falls back to a plain sentence for unknown values", () => {
    expect(errorText(undefined)).toBe("Something went wrong.");
  });
});

describe("statusSentence", () => {
  it("describes a refreshable active connection", () => {
    expect(legacyStatus({ accountLabel: "octocat" })).toMatch(
      /as octocat.*Renews itself/,
    );
  });

  it("prefers the provider's own detail for needs_reauth", () => {
    const row = {
      status: "needs_reauth",
      statusDetail: "Token revoked",
    } as const;
    expect(legacyStatus(row)).toBe("Token revoked");
  });

  it("explains expiry when there is no refresh token", () => {
    expect(legacyStatus({ status: "expired" })).toMatch(/no refresh token/);
  });
});

describe("docLink", () => {
  function expectLink(
    name: string,
    url: string,
    short = "Docs",
    label = `${name} documentation`,
  ) {
    expect(docLink(name, url)).toEqual({ url, label, short });
  }

  it("calls a page on fnox's site fnox's documentation, never the product's", () => {
    const url = "https://fnox.jdx.dev/providers/bitwarden.html";
    expectLink("Bitwarden", url, "fnox docs", "fnox documentation");
  });

  it("calls a bare marketing homepage a website", () => {
    expectLink("Adobe", "https://adobe.io", "Website", "Adobe website");
    expectLink("Lucid", "https://lucid.app/", "Website", "Lucid website");
  });

  it("keeps the front page of a documentation host documentation", () => {
    expectLink("Nebius", "https://docs.tokenfactory.nebius.com/");
    expectLink("Workday", "https://doc.workday.com/");
  });

  it("calls a path on the product's own site documentation", () => {
    expectLink("Bitwarden", "https://bitwarden.com/help/bitwarden-apis/");
  });

  it("draws nothing for an absent, malformed or non-https address", () => {
    for (const url of [null, "not a url", "http://example.com/docs"])
      expect(docLink("X", url)).toBeNull();
  });
});

describe("the catalog's documentation links", () => {
  const rows = catalogProviders();
  const fnox = (row: (typeof rows)[number]) => isFnoxLink(row.docsUrl ?? "");

  it("never labels fnox's page as the product's documentation", () => {
    for (const row of rows) {
      const link = docLink(row.displayName, row.docsUrl);
      if (fnox(row)) expect(link?.label, row.id).toBe("fnox documentation");
      else expect(link?.label, row.id).not.toBe("fnox documentation");
    }
  });

  it("points a vendor's product at the vendor, leaving fnox only where the row is fnox's own concept", () => {
    const fnoxOnly = rows
      .filter(fnox)
      .map((row) => row.id)
      .sort();
    // Only fnox documents these providers.
    expect(fnoxOnly).toEqual([
      "custom-command",
      "encrypted-remote",
      "keychain",
      "plain",
      "sealed-local",
    ]);
  });
});
