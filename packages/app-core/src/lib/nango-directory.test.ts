import { overlapCast } from "@opensesame/os-domain";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { jsonResponse as reply } from "./__tests__/identity-session-support.js";
import { localNetworkFetchSeams } from "./local-network-fetch.js";
import {
  DirectoryError,
  listDirectory,
  normalizeDirectoryEndpoint,
  parseConnections,
  parseIntegrations,
} from "./nango-directory.js";

type DirectoryFetch = typeof fetch;

function server(
  handlers: ReadonlyArray<readonly [string, () => Response]>,
): DirectoryFetch {
  const routes = new Map(handlers);
  const fn = vi.fn(async (input: RequestInfo | URL) => {
    const path = new URL(String(input)).pathname;
    const handler = routes.get(path);
    if (!handler) return reply({ error: { code: "not_found" } }, 404);
    return handler();
  });
  return overlapCast(fn);
}

describe("the endpoint rule", () => {
  it("keeps https anywhere and http on loopback, without a trailing slash", () => {
    expect(normalizeDirectoryEndpoint("https://api.nango.dev/")).toBe(
      "https://api.nango.dev",
    );
    expect(normalizeDirectoryEndpoint("http://localhost:3003")).toBe(
      "http://localhost:3003",
    );
    expect(normalizeDirectoryEndpoint("http://nango.internal:3003")).toBeNull();
    expect(normalizeDirectoryEndpoint("https://u:p@api.nango.dev")).toBeNull();
    // The listing routes are appended to what passes here, so a query would
    // be rewritten and a fragment could steer the request onto the credential
    // route.
    expect(
      normalizeDirectoryEndpoint("https://api.nango.dev/?env=prod"),
    ).toBeNull();
    expect(
      normalizeDirectoryEndpoint("https://api.nango.dev/connection/abc#x"),
    ).toBeNull();
    // An empty fragment is dropped, so nothing of it reaches the wire.
    expect(
      normalizeDirectoryEndpoint("https://api.nango.dev/connection/abc#"),
    ).toBe("https://api.nango.dev/connection/abc");
    expect(normalizeDirectoryEndpoint("https://proxy.example/nango/")).toBe(
      "https://proxy.example/nango",
    );
    expect(normalizeDirectoryEndpoint("not a url")).toBeNull();
    expect(normalizeDirectoryEndpoint("   ")).toBeNull();
  });
});

describe("reading the listing", () => {
  it("reads today's shapes and names each connection after its integration", () => {
    const integrations = parseIntegrations({
      data: [
        {
          unique_key: "github-prod",
          provider: "github",
          display_name: "GitHub",
        },
        { unique_key: "slack", provider: "slack" },
      ],
    });
    expect(integrations).toEqual([
      { id: "github-prod", provider: "github", displayName: "GitHub" },
      { id: "slack", provider: "slack", displayName: "slack" },
    ]);
    const connections = parseConnections(
      {
        connections: [
          {
            id: 18393,
            connection_id: "octocat",
            provider_config_key: "github-prod",
            provider: "github",
            created: "2026-09-01T00:00:00Z",
            errors: [{ type: "auth" }],
            end_user: { id: "u1", email: "octo@example.com" },
          },
          { connection_id: "", provider_config_key: "slack" },
        ],
      },
      integrations,
    );
    expect(connections).toEqual([
      {
        id: "18393",
        connectionId: "octocat",
        integrationId: "github-prod",
        provider: "github",
        displayName: "GitHub",
        endUser: "octo@example.com",
        createdAt: "2026-09-01T00:00:00Z",
        errors: 1,
      },
    ]);
  });

  it("reads the older shapes too", () => {
    expect(
      parseIntegrations({
        configs: [{ unique_key: "hubspot", provider: "hubspot" }],
      }),
    ).toEqual([{ id: "hubspot", provider: "hubspot", displayName: "hubspot" }]);
    expect(
      parseConnections(
        {
          connections: [
            { connection_id: "c1", provider_config_key: "hubspot" },
          ],
        },
        [],
      ),
    ).toEqual([
      {
        id: "",
        connectionId: "c1",
        integrationId: "hubspot",
        provider: "hubspot",
        displayName: "hubspot",
        endUser: null,
        createdAt: null,
        errors: 0,
      },
    ]);
  });

  it("drops anything that is not a listing row, credentials included", () => {
    const [row] = parseConnections(
      {
        connections: [
          {
            connection_id: "c1",
            provider_config_key: "github",
            credentials: { access_token: "gho_secret" },
          },
        ],
      },
      [],
    );
    expect(JSON.stringify(row)).not.toContain("gho_secret");
    expect(parseConnections("nope", [])).toEqual([]);
    expect(parseIntegrations(null)).toEqual([]);
  });
});

describe("the two calls", () => {
  const originalEligible = localNetworkFetchSeams.eligible;
  beforeEach(() => {
    localNetworkFetchSeams.eligible = () => true;
  });
  afterEach(() => {
    localNetworkFetchSeams.eligible = originalEligible;
    vi.useRealTimers();
  });

  it("sends the key as a bearer token and falls back to the older path", async () => {
    const fetchImpl = server([
      [
        "/integrations",
        () => reply({ data: [{ unique_key: "github", provider: "github" }] }),
      ],
      [
        "/connection",
        () =>
          reply({
            connections: [
              { connection_id: "c1", provider_config_key: "github" },
            ],
          }),
      ],
    ]);
    const listing = await listDirectory(
      "https://api.nango.dev",
      "sk-env",
      fetchImpl,
    );
    expect(listing.connections.map((row) => row.connectionId)).toEqual(["c1"]);
    const calls = vi.mocked(fetchImpl).mock.calls;
    expect(calls.map(([url]) => String(url))).toEqual([
      "https://api.nango.dev/integrations",
      "https://api.nango.dev/connections",
      "https://api.nango.dev/connection",
    ]);
    // SAFETY: checked invariant established at this contract boundary.
    const init = calls[0]?.[1] as RequestInit;
    expect(new Headers(init.headers).get("authorization")).toBe(
      "Bearer sk-env",
    );
    expect(init.credentials).toBe("omit");
  });

  it("sends no authorization header without a key", async () => {
    const fetchImpl = server([
      ["/integrations", () => reply({ data: [] })],
      ["/connections", () => reply({ connections: [] })],
    ]);
    await listDirectory("http://localhost:3003", "", fetchImpl);
    // SAFETY: checked invariant established at this contract boundary.
    const init = vi.mocked(fetchImpl).mock.calls[0]?.[1] as RequestInit;
    expect(new Headers(init.headers).has("authorization")).toBe(false);
  });

  it("says the key was refused, not that the endpoint is broken", async () => {
    const fetchImpl = server([
      ["/integrations", () => reply({ error: { code: "unauthorized" } }, 401)],
    ]);
    await expect(
      listDirectory("https://api.nango.dev", "bad", fetchImpl),
    ).rejects.toMatchObject({ failure: "refused" });
  });

  it("says when the endpoint did not answer at all", async () => {
    const fetchImpl: DirectoryFetch = overlapCast(
      vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }),
    );
    await expect(
      listDirectory("https://api.nango.dev", "k", fetchImpl),
    ).rejects.toBeInstanceOf(DirectoryError);
    await expect(
      listDirectory("https://api.nango.dev", "k", fetchImpl),
    ).rejects.toMatchObject({ failure: "unanswered" });
  });

  it("refuses an endpoint this page may not call before any request", async () => {
    const fetchImpl: DirectoryFetch = overlapCast(vi.fn());
    await expect(
      listDirectory("http://nango.internal", "k", fetchImpl),
    ).rejects.toMatchObject({ failure: "malformed" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("keeps a local-network directory behind the deployment's fence", async () => {
    localNetworkFetchSeams.eligible = () => false;
    const fetchImpl: DirectoryFetch = overlapCast(vi.fn());
    await expect(
      listDirectory("http://localhost:3003", "k", fetchImpl),
    ).rejects.toMatchObject({ failure: "malformed" });
    expect(fetchImpl).not.toHaveBeenCalled();
    // https anywhere is not the local network.
    const hosted = server([
      ["/integrations", () => reply({ data: [] })],
      ["/connections", () => reply({ connections: [] })],
    ]);
    await expect(
      listDirectory("https://api.nango.dev", "k", hosted),
    ).resolves.toEqual({ integrations: [], connections: [] });
  });

  it("gives up on a body that never arrives", async () => {
    vi.useFakeTimers();
    const fetchImpl: DirectoryFetch = overlapCast(
      vi.fn(async () =>
        overlapCast({
          status: 200,
          json: () => new Promise(() => {}),
        }),
      ),
    );
    const read = listDirectory("https://api.nango.dev", "k", fetchImpl);
    const outcome = expect(read).rejects.toMatchObject({
      failure: "unanswered",
    });
    await vi.advanceTimersByTimeAsync(9000);
    await outcome;
  });
});
