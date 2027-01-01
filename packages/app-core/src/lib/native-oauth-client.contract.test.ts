import { afterEach, describe, expect, it } from "vitest";
import { readDeviceRows } from "./device-connector-records.js";
import {
  loadNativeConnectorRecord,
  updateNativeConnector,
} from "./native-connector-store.js";

import {
  CLIENT_SECRET,
  nativeOAuthClientFixture,
} from "./native-oauth-client.test-support.js";
import {
  beginNativeOAuthClient,
  configureNativeOAuthClient,
  nativeOAuthClientClassification,
  nativeOAuthClientTarget,
  readNativeOAuthClientSecret,
} from "./native-oauth-client-config.js";
import { exchangeNativeOAuthClient } from "./native-oauth-client-exchange.js";
import { verifyNativeOAuthMcpResource } from "./native-oauth-mcp-operations.js";
import { verifyNativeOAuthResource } from "./native-oauth-resource.js";
import {
  nativeOAuthGuard,
  requireNativeOAuthRecord,
} from "./native-oauth-session.js";

const closing: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of closing.splice(0).reverse()) await close();
});

async function startFixture(
  method?: Parameters<typeof nativeOAuthClientFixture>[0],
) {
  const fixture = await nativeOAuthClientFixture(method);
  closing.push(fixture.close);
  return fixture;
}

/** What the fixture provider answers with, where it differs from the plain contract. */
type TokenAnswer = {
  scope?: string;
  tokenType?: string | null;
  expiresAsText?: boolean;
};

/** A configured client for a provider whose preset names a contract of its own (ADR 0218). */
async function setup(
  providerId: string,
  requested: readonly string[],
  answer: TokenAnswer = {},
) {
  const fixture = await startFixture("client_secret_post");
  fixture.input.providerId = providerId;
  fixture.input.requestedScopes.user = [...requested];
  fixture.state.scope = answer.scope ?? requested.join(" ");
  if (answer.tokenType !== undefined)
    fixture.state.tokenType = answer.tokenType;
  if (answer.expiresAsText) fixture.state.expiresAsText = true;
  return authorize(fixture);
}

async function authorize(
  fixture: Awaited<ReturnType<typeof nativeOAuthClientFixture>>,
) {
  const saved = await configureNativeOAuthClient(fixture.input, fixture.owner);
  const { authorization, search } = await challenge(
    fixture,
    saved.connectionId,
  );
  return { ...fixture, saved, authorization, search };
}

async function challenge(
  fixture: Awaited<ReturnType<typeof startFixture>>,
  connectionId: string,
) {
  const authorization = new URL(
    await beginNativeOAuthClient(connectionId, fixture.owner),
  );
  fixture.state.challenge =
    authorization.searchParams.get("code_challenge") ?? "";
  const search = new URLSearchParams({
    native_state: authorization.searchParams.get("state") ?? "",
    native_code: "one-use-code",
  }).toString();
  return { authorization, search };
}

describe("the authorization request names what the provider's contract asks for", () => {
  it("adds Atlassian's audience and consent prompt, and nothing the flow already set", async () => {
    const f = await setup("jira", ["read:me", "offline_access"]);
    expect(f.authorization.searchParams.get("audience")).toBe(
      "api.atlassian.com",
    );
    expect(f.authorization.searchParams.get("prompt")).toBe("consent");
    expect(f.authorization.searchParams.get("scope")).toBe(
      "read:me offline_access",
    );
    expect(f.authorization.searchParams.get("code_challenge_method")).toBe(
      "S256",
    );
  });

  it("separates Slack's scopes with commas and asks for no user token it would not keep", async () => {
    const f = await setup("slack", ["chat:write", "channels:read"]);
    expect(f.authorization.searchParams.get("scope")).toBe(
      "chat:write,channels:read",
    );
    expect(f.authorization.searchParams.has("user_scope")).toBe(false);
  });

  it("sends no scope at all for a provider that takes none (Notion)", async () => {
    const f = await setup("notion", []);
    expect(f.authorization.searchParams.has("scope")).toBe(false);
    expect(f.authorization.searchParams.get("owner")).toBe("user");
  });

  it("sends a provider with no preset the plain request it always had", async () => {
    const f = await setup("byo-oauth", ["read:items"]);
    expect(f.authorization.searchParams.get("scope")).toBe("read:items");
    expect(f.authorization.searchParams.has("audience")).toBe(false);
    expect(f.authorization.searchParams.has("owner")).toBe(false);
  });
});

async function exchangeGrant(f: Awaited<ReturnType<typeof authorize>>) {
  const receipt = await exchangeNativeOAuthClient(f.search, f.owner);
  return requireNativeOAuthRecord(
    receipt.connectionId,
  ).privateState.recovery.find((entry) => entry.id === receipt.intentId)?.grant;
}

describe("the token answer is read as the provider gives it", () => {
  it("accepts Slack's bot token with comma-separated scopes", async () => {
    const f = await setup("slack", ["chat:write", "channels:read"], {
      scope: "chat:write,channels:read",
      tokenType: "bot",
    });
    const grant = await exchangeGrant(f);
    expect(grant?.scopes).toEqual(["chat:write", "channels:read"]);
  });

  it("accepts a token with no type only where the provider's contract has none (Shopify)", async () => {
    const shopify = await setup("shopify", ["read_products"], {
      scope: "read_products",
      tokenType: null,
    });
    await expect(
      exchangeNativeOAuthClient(shopify.search, shopify.owner),
    ).resolves.toMatchObject({ connectionId: shopify.saved.connectionId });
    const other = await setup("asana", ["read:items"], { tokenType: null });
    await expect(
      exchangeNativeOAuthClient(other.search, other.owner),
    ).rejects.toMatchObject({ code: "provider" });
  });

  it("accepts an expiry the provider gives as a numeric string", async () => {
    const f = await setup("box", ["read:items"], { expiresAsText: true });
    const grant = await exchangeGrant(f);
    expect(grant?.expiresAt).toBeGreaterThan(Date.now());
  });

  it("still refuses a token type that is not a bearer token", async () => {
    const f = await setup("slack", ["chat:write"], { tokenType: "mac" });
    await expect(
      exchangeNativeOAuthClient(f.search, f.owner),
    ).rejects.toMatchObject({ code: "provider" });
  });
});

it("requires selected permission evidence when the token endpoint returns scopes", async () => {
  const f = await startFixture("none");
  const { saved, search } = await authorize(f);
  f.state.scope = "different:scope";
  await expect(
    exchangeNativeOAuthClient(search, f.owner),
  ).rejects.toMatchObject({ code: "scope" });
  const record = requireNativeOAuthRecord(saved.connectionId);
  expect(record.privateState.grants).toEqual({});
  expect(record.privateState.recovery[0]).toMatchObject({
    credentials: { phase: "verify", protocol_valid: "false" },
    grant: { accessToken: "issued-access-1", scopes: ["different:scope"] },
  });
  async function expectBlocked(code: "cleanup" | "scope") {
    for (const verify of [
      verifyNativeOAuthResource,
      verifyNativeOAuthMcpResource,
    ]) {
      await expect(verify(saved.connectionId, f.owner)).rejects.toMatchObject({
        code,
      });
    }
  }
  await expectBlocked("cleanup");
  await updateNativeConnector(
    record.connectionId,
    nativeOAuthGuard(record),
    nativeOAuthClientClassification(),
    (current) => {
      const intent = current.privateState.recovery[0];
      if (!intent?.credentials) throw new Error("Missing retained grant");
      intent.credentials.protocol_valid = "true";
      return current;
    },
  );
  await expectBlocked("scope");
  expect(f.requests).toHaveLength(1);
});

const emptyOptionalControls = {
  token_relay_url: "",
  resource_protocol: "",
  mcp_endpoint: "",
  mcp_transport: "",
  mcp_post_endpoint: "",
};
async function authenticate(
  f: Awaited<ReturnType<typeof nativeOAuthClientFixture>>,
  connectionId: string,
) {
  await exchangeNativeOAuthClient(
    (await challenge(f, connectionId)).search,
    f.owner,
  );
  return verifyNativeOAuthResource(connectionId, f.owner);
}
it.each(["none", "client_secret_basic", "client_secret_post"] as const)(
  "connects the actual %s resource without a relay and preserves saved access across blank optional form controls",
  async (method) => {
    const f = await startFixture(method);
    const input = {
      ...f.input,
      parameters: { ...f.input.parameters, ...emptyOptionalControls },
    };
    const saved = await configureNativeOAuthClient(input, f.owner);
    const { client_id, ...expectedParameters } = f.input.parameters;
    expect(saved.configuration.clientId).toBe(client_id);
    expect(saved.configuration.parameters).toEqual({
      ...expectedParameters,
      redirect_uri: f.owner.redirectUri,
    });
    expect(() =>
      nativeOAuthClientTarget({
        ...saved.configuration,
        parameters: { ...saved.configuration.parameters, token_relay_url: "" },
      }),
    ).toThrow();
    const connected = await authenticate(f, saved.connectionId);
    expect(connected.view.status).toBe("connected");
    expect(connected.body).toEqual({
      projects: [{ id: "project-42", name: "Actual configured project" }],
    });
    expect(readNativeOAuthClientSecret(saved.connectionId, f.owner)).toBe(
      method === "none" ? undefined : CLIENT_SECRET,
    );
    const before = loadNativeConnectorRecord(saved.connectionId);
    const renamedInput = {
      ...input,
      connectionId: saved.connectionId,
      revision: connected.view.revision,
      displayName: "Saved native resource",
      credentials: { client_secret: "" },
    };
    const renamed = await configureNativeOAuthClient(renamedInput, f.owner);
    expect(renamed.configuration.displayName).toBe("Saved native resource");
    expect(renamed.status).toBe("connected");
    const after = loadNativeConnectorRecord(saved.connectionId);
    expect(after?.privateState).toEqual(before?.privateState);
    expect(after?.runtime).toEqual(before?.runtime);
    expect(renamed.fingerprint).toBe(saved.fingerprint);
    const unchanged = await configureNativeOAuthClient(
      { ...renamedInput, revision: renamed.revision },
      f.owner,
    );
    expect(unchanged.revision).toBe(renamed.revision);
    expect(f.requests.map((request) => request.path)).toEqual([
      "/token",
      "/resource",
    ]);
    expect(f.requests[1]?.authorization).toBe("Bearer issued-access-1");
    expect(JSON.stringify(readDeviceRows())).not.toContain(CLIENT_SECRET);
  },
);
it("stays connected after offline consent is proven by a refresh token", async () => {
  const f = await startFixture("client_secret_post");
  f.state.resourceParameter = "omit";
  const input = {
    ...f.input,
    parameters: { ...f.input.parameters, resource_parameter: "omit" as const },
    requestedScopes: { user: ["offline_access", "read:items"] },
  };
  const saved = await configureNativeOAuthClient(input, f.owner);
  const connected = await authenticate(f, saved.connectionId);
  expect(connected.view.status).toBe("connected");
  expect(connected.view.grants[0]?.grantedScopes).toEqual(["read:items"]);
});

it.each([
  ["token_relay_url", "http://relay.example/token"],
  ["token_relay_url", "not-a-url"],
  ["token_endpoint", ""],
  ["token_auth_method", ""],
  ["unknown_parameter", ""],
])(
  "rejects invalid or unknown form parameter %s=%s before custody or egress",
  async (key, value) => {
    const f = await startFixture();
    await expect(
      configureNativeOAuthClient(
        {
          ...f.input,
          parameters: {
            ...f.input.parameters,
            ...emptyOptionalControls,
            [key]: value,
          },
        },
        f.owner,
      ),
    ).rejects.toThrow();
    expect(readDeviceRows()).toHaveLength(0);
    expect(f.requests).toHaveLength(0);
  },
);
it("retains an explicitly configured HTTPS relay instead of treating it as absent", async () => {
  const f = await startFixture();
  const relay = "https://operator-relay.example/oauth/token?provider=custom";
  const saved = await configureNativeOAuthClient(
    {
      ...f.input,
      parameters: { ...f.input.parameters, token_relay_url: relay },
    },
    f.owner,
  );
  expect(nativeOAuthClientTarget(saved.configuration).token_relay_url).toBe(
    relay,
  );
  expect(f.requests).toHaveLength(0);
});
