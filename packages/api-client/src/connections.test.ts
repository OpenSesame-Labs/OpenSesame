import { describe, expect, it } from "vitest";
import { json, jsonClient, serving } from "./json-client.test-support.js";

const egress = {
  scheme: "https",
  authorities: ["api.github.com"],
  path_prefixes: [],
};

const connection = {
  connection_id: "connection_01J",
  integration_id: "integration_01J",
  connection_ref: "conn://acme/web/github/main",
  logical_name: "github/main",
  display_name: "GitHub — acme",
  provider_id: "github",
  status: "active",
  status_detail: null,
  organization_id: "organization_01J",
  project_id: null,
  owner_kind: "organization",
  shareability: "private",
  materialization: "deny",
  requested_scopes: ["repo"],
  granted_scopes: ["repo"],
  account_label: "acme",
  expires_at: "2026-08-08T11:00:00.000Z",
  refreshable: true,
  last_refreshed_at: null,
  max_invoke_level: 2,
  egress,
  bindings: [],
  created_at: "2026-08-08T10:00:00.000Z",
  updated_at: "2026-08-08T10:00:00.000Z",
};

const integration = {
  id: "integration_01J",
  key: "engineering",
  provider_id: "github",
  display_name: "Engineering GitHub",
  source: "organization",
  enabled: true,
  configured: true,
  callback_url: "https://host.test:8787/api/v1/oauth/callback/github",
  scopes: ["read:user"],
  client_id_hint: "***1234",
  has_client_secret: true,
  connection_count: 0,
  created_by: "principal:admin",
  created_at: "2026-08-08T10:00:00.000Z",
  updated_at: "2026-08-08T10:00:00.000Z",
};

describe("api-client connections", () => {
  it("discovers Host credentials without receiving their values", async () => {
    const { client, expectRoutes } = serving({ configured: 2 });
    await expect(client.discoverConnections()).resolves.toEqual({
      configured: 2,
    });
    expectRoutes("POST connections/discover");
  });

  it("parses a connection list", async () => {
    const { client } = serving({ connections: [connection] });
    const res = await client.listConnections();
    expect(res.connections[0]?.connection_ref).toBe(
      "conn://acme/web/github/main",
    );
  });

  it("parses the provider catalog", async () => {
    const { client, expectRoutes } = jsonClient(() =>
      json({
        providers: [
          {
            id: "github",
            display_name: "GitHub",
            category: "developer",
            docs_url: "https://docs.github.com/apps/oauth-apps",
            provenance_url: "https://docs.github.com/apps/oauth-apps",
            catalog_revision: "2026-08-10.1",
            auth_kind: "oauth2_authorization_code",
            supports_refresh: true,
            configured: false,
            callback_url: "https://host.test:8787/api/v1/oauth/callback/github",
            missing_config: ["OPENSESAME_PROVIDER_GITHUB_CLIENT_ID"],
            scopes: [],
            egress,
            operations: [],
          },
        ],
      }),
    );
    const res = await client.listProviders();
    expect(res.providers[0]?.configured).toBe(false);
    expectRoutes("GET providers");
  });

  it("manages safe integration metadata", async () => {
    const { client, calls, expectRoutes } = jsonClient((url, init) => {
      if (init?.method === "DELETE") return new Response(null, { status: 204 });
      if (url.endsWith("/integrations")) {
        return init?.method === "POST"
          ? json(integration)
          : json({ integrations: [integration] });
      }
      return json(integration);
    });
    expect((await client.listIntegrations()).integrations).toHaveLength(1);
    expect((await client.getIntegration("integration_01J")).key).toBe(
      "engineering",
    );
    await client.createIntegration({
      key: "engineering",
      provider_id: "github",
      display_name: "Engineering GitHub",
      client_secret: "write-only",
    });
    await client.updateIntegration("integration_01J", {
      display_name: "Engineering",
    });
    await client.deleteIntegration("integration_01J");
    expect(calls[3]?.body).not.toContain("client_secret");
    expectRoutes(
      "GET integrations",
      "GET integrations/integration_01J",
      "POST integrations",
      "PATCH integrations/integration_01J",
      "DELETE integrations/integration_01J",
    );
  });

  it("posts create, authorize, credential and binding bodies", async () => {
    const { client, calls, expectRoutes } = jsonClient((url) =>
      url.endsWith("/authorize")
        ? json({
            authorization_url: "https://github.com/login/oauth/authorize?x=1",
            state: "state_01J",
            expires_at: "2026-08-08T10:10:00.000Z",
          })
        : json(connection),
    );

    await client.createConnection({
      integration_id: "integration_01J",
      provider_id: "github",
      scopes: ["repo"],
    });
    const auth = await client.authorizeConnection("connection_01J");
    await client.setConnectionCredential("connection_01J", "key_live");
    await client.bindConnection("connection_01J", {
      target_kind: "agent",
      target_id: "agent_01J",
    });

    expect(auth.state).toBe("state_01J");
    expectRoutes(
      "POST connections",
      "POST connections/connection_01J/authorize",
      "POST connections/connection_01J/credential",
      "POST connections/connection_01J/bindings",
    );
    expect(calls[2]?.body).toBe('{"value":"key_live"}');
    expect(calls[0]?.body).toContain('"provider_id":"github"');
    expect(calls[3]?.body).toContain('"target_kind":"agent"');
  });

  it("refreshes, revokes, unbinds and reads events", async () => {
    const { client, expectRoutes } = jsonClient((url, init) => {
      if (init?.method === "DELETE" && url.endsWith("/connection_01J")) {
        return json({ revoked: true, provider_revocation: "unsupported" });
      }
      if (url.endsWith("/events")) {
        return json({
          events: [
            {
              id: "event_01J",
              kind: "refreshed",
              at: "2026-08-08T10:00:02.000Z",
              detail: null,
            },
          ],
        });
      }
      return json(connection);
    });

    const id = connection.connection_id;
    expect((await client.refreshConnection(id)).status).toBe("active");
    expect((await client.getConnection(id)).provider_id).toBe("github");
    const unbound = await client.unbindConnection(id, "binding_01J");
    expect(unbound.connection_id).toBe("connection_01J");
    expect((await client.connectionEvents(id)).events[0]?.kind).toBe(
      "refreshed",
    );
    const revoked = await client.revokeConnection(id);
    expect(revoked.provider_revocation).toBe("unsupported");
    expectRoutes(
      "POST connections/connection_01J/refresh",
      "GET connections/connection_01J",
      "DELETE connections/connection_01J/bindings/binding_01J",
      "GET connections/connection_01J/events",
      "DELETE connections/connection_01J",
    );
  });

  it("surfaces the broker error code from an {error, hint} body", async () => {
    const { client } = serving(
      {
        error: "provider_unconfigured",
        hint: "Set OPENSESAME_PROVIDER_GITHUB_CLIENT_ID.",
      },
      409,
    );
    await expect(
      client.createConnection({
        integration_id: "integration_01J",
        provider_id: "github",
      }),
    ).rejects.toThrow("connection_create_failed:409:provider_unconfigured");
  });

  it("falls back to the status when the error body is not JSON", async () => {
    const { client } = jsonClient(() => new Response("nope", { status: 502 }));
    await expect(client.listConnections()).rejects.toThrow(
      "connections_failed:502",
    );
  });

  it("fails loudly when a response carries token material", async () => {
    const { client } = serving({
      connections: [{ ...connection, access_token: "at_live" }],
    });
    await expect(client.listConnections()).rejects.toThrow();
  });
});
