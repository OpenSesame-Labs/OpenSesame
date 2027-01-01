import { describe, expect, it } from "vitest";
import { isConnectionCatalogProvider } from "./catalog-provider.js";
import { connectPlan, isRefusedPlan } from "./connect-plan.js";
import {
  type ConnectorBrowserRoute,
  type ConnectorCardActionContext,
  connectorCardAction,
} from "./connector-action-capability.js";
import { getBundledProviders } from "./embedded-catalog.js";
import type { NativeConnectorView } from "./native-connector-view.js";
import { mergeVercelCatalog } from "./vercel-connect-catalog.js";

const NOW = 1000;
const provider = { id: "openrouter" };
const connection = {
  providerId: provider.id,
  connectionId: "native-openrouter",
  status: "active" as const,
};
function view(
  providerId = provider.id,
  method: NativeConnectorView["configuration"]["method"] = "oauth",
): NativeConnectorView {
  const fingerprint = "a".repeat(64);
  return {
    providerId,
    connectionId: connection.connectionId,
    revision: 1,
    fingerprint,
    configuration: {
      version: 1,
      providerId,
      method,
      displayName: "OpenRouter",
      icon: "",
      parameters: {},
      requestedScopes: {},
      targetIds: {},
      fingerprint,
    },
    status: "connected",
    identity: {
      id: "verified-account",
      label: "Verified account",
      kind: "provider-account",
      assurance: "account-verified",
    },
    targets: [],
    grants: [
      {
        actor: "user",
        label: "Authorized user",
        permissionState: "provider-managed",
        grantedScopes: [],
        expiresAt: NOW + 1,
        needsReauth: false,
      },
    ],
    verifiedAt: NOW - 1,
    recovery: [],
  };
}
function context(
  overrides: Partial<ConnectorCardActionContext> = {},
): ConnectorCardActionContext {
  return { routes: [], now: NOW, ...overrides };
}

function installedAction(providerId: string, nativeView: NativeConnectorView) {
  return connectorCardAction(
    { id: providerId },
    context({ connection: { ...connection, providerId }, nativeView }),
  ).kind;
}
function route(method: ConnectorBrowserRoute["method"], available = true) {
  return { method, available };
}
function expectConnect(
  id: string,
  routes: ConnectorBrowserRoute[],
  method: ConnectorBrowserRoute["method"],
) {
  expect(connectorCardAction({ id }, context({ routes }))).toEqual({
    kind: "connect",
    glyph: "plus",
    method,
  });
}

describe("connector card actions", () => {
  it("accepts a provider-verified Vault token that reports no account identity", () => {
    const record = view("vault", "api-key");
    record.identity = null;
    expect(installedAction("vault", record)).toBe("configure");
    record.grants = [];
    expect(installedAction("vault", record)).toBe("resume");
  });
  it("recognizes an actually verified MCP resource without inventing an account or credentials", () => {
    const method = connectPlan("notion")?.methods.find(
      (entry) => entry.kind === "mcp",
    );
    if (method?.kind !== "mcp" || method.mcp.status !== "ok")
      throw new Error("Expected published Notion resource");
    const resource = method.mcp.resource ?? method.mcp.url;
    const record = view("notion", "mcp");
    record.configuration.parameters = { mcp_url: method.mcp.url };
    record.configuration.targetIds = { mcp: resource };
    record.targets = [{ id: resource, label: resource, kind: "mcp-resource" }];
    record.identity = null;
    record.grants = [];
    expect(installedAction("notion", record)).toBe("configure");
    const mutations: ((proof: NativeConnectorView) => void)[] = [
      (proof) => {
        proof.verifiedAt = null;
      },
      (proof) => {
        proof.targets = [];
      },
      (proof) => {
        proof.targets[0].kind = "configuration";
      },
      (proof) => {
        proof.targets[0].id = "https://different.example/mcp";
      },
      (proof) => {
        proof.configuration.targetIds.mcp = "https://different.example/mcp";
      },
      (proof) => {
        proof.configuration.parameters.mcp_url =
          "https://different.example/mcp";
      },
      (proof) => {
        proof.configuration.fingerprint = "c".repeat(64);
      },
      (proof) => {
        proof.status = "configuration";
      },
    ];
    for (const mutate of mutations) {
      const changed = structuredClone(record);
      mutate(changed);
      expect(installedAction("notion", changed)).toBe("resume");
    }
  });
  it("offers Vault's approved OIDC login before a manually pasted token", () => {
    expectConnect("vault", [route("api-key"), route("oidc")], "oidc");
  });
  it("does not advertise browser connection for any listed identity without an admitted route", () => {
    const providers = mergeVercelCatalog(getBundledProviders()).filter(
      isConnectionCatalogProvider,
    );
    expect(providers.length).toBeGreaterThan(0);
    const ids = providers.map((entry) => entry.id);
    expect(ids).toContain("byo-ai");
    expect(new Set(ids).size).toBe(providers.length);
    for (const entry of providers) {
      const expected = isRefusedPlan(entry.id) ? "unavailable" : "native";
      const action = connectorCardAction(
        entry,
        context({ routes: [], nativeRequired: true }),
      );
      expect(action.kind, entry.id).toBe(expected);
      expect(action.glyph, entry.id).not.toBe("plus");
      const saved = connectorCardAction(
        entry,
        context({
          routes: [],
          nativeRequired: true,
          connection: { ...connection, providerId: entry.id },
        }),
      );
      expect(saved.kind, entry.id).toBe(expected);
      expect(saved.glyph, entry.id).not.toBe("ellipsis");
    }
  });
  it("prefers actual provider consent over a credential field, independent of registry order", () => {
    expectConnect(
      provider.id,
      [route("api-key"), route("mcp"), route("oauth")],
      "oauth",
    );
  });
  it("does not turn unavailable OAuth or a missing driver into a connect button", () => {
    expect(
      connectorCardAction(
        { id: "google" },
        context({
          routes: [route("oauth", false)],
          nativeRequired: true,
        }),
      ),
    ).toEqual({ kind: "native", glyph: "computer" });
    expect(connectorCardAction(provider, context())).toEqual({
      kind: "unavailable",
      glyph: "blocked",
    });
  });
  it("selects an admitted MCP route when the provider's REST OAuth is blocked", () => {
    expectConnect("resend", [route("oauth", false), route("mcp")], "mcp");
  });
  it("requires actual verified native access for the installed ellipsis", () => {
    expect(
      connectorCardAction(
        provider,
        context({ connection, nativeView: view() }),
      ),
    ).toEqual({
      kind: "configure",
      glyph: "ellipsis",
      connectionId: connection.connectionId,
    });
    expect(connectorCardAction(provider, context({ connection })).kind).toBe(
      "unavailable",
    );
    const draft = view();
    draft.status = "configuration";
    draft.verifiedAt = null;
    expect(installedAction(provider.id, draft)).toBe("resume");
  });
  it("refuses stale, expired, unbound, and mismatched installed proofs", () => {
    const mutations: ((record: NativeConnectorView) => void)[] = [
      (record) => {
        record.grants = [];
      },
      (record) => {
        record.recovery = [
          {
            id: "cleanup",
            kind: "revoke",
            label: "Cleanup",
            detail: "Cleanup",
          },
        ];
      },
      (record) => {
        record.verifiedAt = null;
      },
      (record) => {
        record.verifiedAt = Number.NaN;
      },
      (record) => {
        record.status = "reauthorize";
      },
      (record) => {
        record.providerId = "gitlab";
      },
      (record) => {
        record.configuration.providerId = "gitlab";
      },
      (record) => {
        record.connectionId = "other-connection";
      },
      (record) => {
        record.configuration.fingerprint = "b".repeat(64);
      },
      (record) => {
        record.grants[0].expiresAt = NOW;
      },
      (record) => {
        record.grants[0].needsReauth = true;
      },
    ];
    for (const mutate of mutations) {
      const record = view();
      mutate(record);
      expect(installedAction(provider.id, record)).toBe("resume");
    }
  });
  it("does not let a specialized proof override a conflicting native record", () => {
    const record = view();
    record.status = "configuration";
    expect(
      connectorCardAction(
        provider,
        context({ connection, nativeView: record, specializedVerified: true }),
      ).kind,
    ).toBe("resume");
    expect(
      connectorCardAction(
        provider,
        context({ connection, specializedVerified: true }),
      ).kind,
    ).toBe("configure");
    expect(
      connectorCardAction(
        provider,
        context({
          connection: { ...connection, status: "expired" },
          specializedVerified: true,
        }),
      ).kind,
    ).toBe("resume");
  });
  it("does not confuse another provider or a revoked record with an installation", () => {
    const routes = [{ method: "oauth" as const, available: true }];
    expect(
      connectorCardAction(
        provider,
        context({
          routes,
          connection: { ...connection, providerId: "gitlab" },
        }),
      ).kind,
    ).toBe("connect");
    expect(
      connectorCardAction(
        provider,
        context({
          routes,
          connection: { ...connection, status: "revoked" },
          nativeView: view(),
        }),
      ).kind,
    ).toBe("connect");
  });
  it("configures admitted read-only Stripe access after verification", () => {
    expect(
      connectorCardAction(
        { id: "stripe" },
        context({
          routes: [route("api-key")],
          connection: { ...connection, providerId: "stripe" },
          specializedVerified: true,
          nativeRequired: true,
        }),
      ),
    ).toEqual({
      kind: "configure",
      glyph: "ellipsis",
      connectionId: connection.connectionId,
    });
  });
  it("represents outside-browser capability without inventing an installer", () => {
    expect(
      connectorCardAction(
        { id: "keychain" },
        context({ nativeRequired: true }),
      ),
    ).toEqual({ kind: "native", glyph: "computer" });
    const install = {
      kind: "pair" as const,
      href: "/settings/connections/tailscale",
      label: "Pair Tailscale daemon",
    };
    expect(
      connectorCardAction(
        { id: "tailscale" },
        context({ nativeInstall: install }),
      ),
    ).toEqual({ kind: "native", glyph: "computer", install });
    expect(
      connectorCardAction(
        provider,
        context({ nativeInstall: { ...install, href: "" } }),
      ).kind,
    ).toBe("unavailable");
  });
});
