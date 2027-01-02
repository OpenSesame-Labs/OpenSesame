/**
 * Test fixture: the provider catalog, connection record and router mount the
 * Connections suites render against. Lifted out of
 * `sections/ConnectionsSection.test.tsx` so that suite stays inside the
 * module-size budget (ADR 0093); nothing here mocks a module, so the handles
 * need no `vi.hoisted`.
 */

import {
  type Connection,
  type Provider,
  connectionSeams,
} from "@opensesame/app-core/lib/connections.js";
import { embeddedCatalogSeams } from "@opensesame/app-core/lib/embedded-catalog.js";
import { clearNotices } from "@opensesame/app-core/lib/notices.js";
import { settingsSeams } from "@opensesame/app-core/lib/settings.js";
import { setVercelConnectAuth } from "@opensesame/app-core/lib/vercel-connect.js";
import { vercelCatalogSeams } from "@opensesame/app-core/lib/vercel-connect-catalog.js";
import { cleanup, render } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterAll, afterEach, beforeEach, vi } from "vitest";
import { identityHookSeams } from "../../bindings/identity.js";
import { useOnlineSeams } from "../../lib/use-online.js";
import { vaultHooksSeams } from "../../lib/vault/hooks.js";
import { ConnectionsSection } from "../ConnectionsSection.js";
import { installEmbeddedCatalogFixture } from "./embedded-catalog.test-support.js";

/** Six bundled providers, one per catalog branch the suites exercise. */
export const CONNECTIONS_CATALOG: Provider[] = (() => {
  const githubProvider: Provider = {
    id: "github",
    displayName: "GitHub",
    category: "developer",
    docsUrl: "https://docs.github.com",
    authKind: "oauth2_authorization_code",
    supportsRefresh: true,
    configured: false,
    autoConfigurable: false,
    missingConfig: ["GITHUB_CLIENT_ID"],
    callbackUrl: null,
    scopes: [
      {
        name: "repo",
        description: "Full repository access",
        sensitive: true,
        default: true,
      },
    ],
    egress: {
      scheme: "https",
      authorities: ["api.github.com"],
      pathPrefixes: [],
    },
    operations: [],
  };

  const linearProvider: Provider = {
    id: "linear",
    displayName: "Linear",
    category: "developer",
    docsUrl: "https://linear.app/docs",
    authKind: "oauth2_authorization_code",
    supportsRefresh: true,
    configured: true,
    autoConfigurable: false,
    missingConfig: [],
    callbackUrl: null,
    scopes: [],
    egress: {
      scheme: "https",
      authorities: ["api.linear.app"],
      pathPrefixes: [],
    },
    operations: [],
  };

  const vercelProvider: Provider = {
    id: "vercel",
    displayName: "Vercel",
    category: "developer",
    docsUrl: "https://vercel.com/docs",
    authKind: "api_key",
    supportsRefresh: false,
    configured: true,
    autoConfigurable: false,
    missingConfig: [],
    callbackUrl: null,
    scopes: [],
    egress: {
      scheme: "https",
      authorities: ["api.vercel.com"],
      pathPrefixes: [],
    },
    operations: [],
  };

  const plainProvider: Provider = {
    ...backendProvider("plain", "Plain storage", "https://example.com/docs"),
    category: "local_storage",
    configured: true,
    autoConfigurable: true,
  };

  const vaultwardenProvider: Provider = {
    ...backendProvider("vaultwarden", "Vaultwarden", "https://example.com/vw"),
    category: "password_managers",
    configured: true,
    configurationFields: [
      {
        name: "server_url",
        label: "Server URL",
        secret: false,
        required: true,
      },
      { name: "api_key", label: "API key", secret: true, required: false },
    ],
  };

  const betterAuthProvider: Provider = {
    ...backendProvider(
      "better-auth",
      "Better Auth",
      "https://better-auth.com/docs/plugins/api-key",
    ),
    category: "identity",
    configured: true,
    egress: { scheme: "none", authorities: [], pathPrefixes: [] },
    operations: ["identity.configure"],
    configurationFields: [
      { name: "base_url", label: "Base URL", secret: false, required: true },
      { name: "api_key", label: "API key", secret: true, required: true },
      {
        name: "api_key_header",
        label: "API key header",
        secret: false,
        required: true,
      },
      {
        name: "config_id",
        label: "Configuration ID",
        secret: false,
        required: false,
      },
    ],
  };

  return [
    githubProvider,
    linearProvider,
    vercelProvider,
    plainProvider,
    vaultwardenProvider,
    betterAuthProvider,
  ];
})();

type ConnectionFixture = Pick<
  Connection,
  "connectionId" | "connectionRef" | "providerId"
> &
  Partial<Connection>;

/** Each call owns its scopes, bindings and egress lists. */
export function connectionRecord(input: ConnectionFixture): Connection {
  const { connectionId, connectionRef, providerId, ...overrides } = input;
  return {
    connectionId,
    connectionRef,
    logicalName: connectionId,
    displayName: connectionId,
    providerId,
    integrationId: null,
    status: "active",
    statusDetail: null,
    organizationId: "",
    projectId: null,
    ownerKind: "user",
    shareability: "private",
    requestedScopes: [],
    grantedScopes: [],
    accountLabel: null,
    expiresAt: null,
    refreshable: false,
    lastRefreshedAt: null,
    maxInvokeLevel: 0,
    egress: { scheme: "https", authorities: [], pathPrefixes: [] },
    bindings: [],
    createdAt: "",
    updatedAt: input.createdAt ?? "",
    ...overrides,
  };
}

export function makeConnection(
  overrides: Partial<Connection> = {},
): Connection {
  return connectionRecord({
    connectionId: "con_1",
    connectionRef: "conn/github/pat",
    logicalName: "github",
    displayName: "GitHub",
    providerId: "github",
    organizationId: "org_1",
    requestedScopes: ["repo"],
    grantedScopes: ["repo"],
    accountLabel: "octocat",
    expiresAt: new Date(Date.now() + 3600_000).toISOString(),
    refreshable: true,
    maxInvokeLevel: 2,
    egress: {
      scheme: "https",
      authorities: ["api.github.com"],
      pathPrefixes: [],
    },
    createdAt: "2026-08-01T00:00:00Z",
    updatedAt: "2026-08-01T00:00:00Z",
    ...overrides,
  });
}

export function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/connections" element={<ConnectionsSection />} />
        <Route
          path="/connections/:providerId"
          element={<ConnectionsSection />}
        />
        <Route
          path="/connections/:providerId/:connectionId"
          element={<ConnectionsSection />}
        />
      </Routes>
    </MemoryRouter>,
  );
}

export function backendProvider(
  id: string,
  displayName = id,
  docsUrl = "https://example.com",
): Provider {
  return {
    id,
    displayName,
    category: "developer",
    authKind: "configuration",
    configured: false,
    docsUrl,
    supportsRefresh: false,
    autoConfigurable: false,
    missingConfig: [],
    callbackUrl: null,
    scopes: [],
    egress: { scheme: "https", authorities: [], pathPrefixes: [] },
    operations: [],
  };
}

export function identityProvider(id: string, displayName = id): Provider {
  return {
    ...backendProvider(id, displayName, "https://example.com/docs"),
    category: "identity",
  };
}

export function backendConnection(overrides: Partial<Connection>): Connection {
  return connectionRecord({
    connectionId: "backend-one",
    providerId: "local-vault",
    connectionRef: "secret-backend://local-vault/one",
    logicalName: "local-vault/one",
    displayName: "Local vault",
    ownerKind: "person",
    updatedAt: "",
    ...overrides,
  });
}

/** Personal vault with a signed-in operator and a fresh connection list per test. */
export function installPersonalConnections() {
  const online = { value: true };
  const listConnections = vi.fn();
  const seams = [
    connectionSeams,
    settingsSeams,
    identityHookSeams,
    useOnlineSeams,
    vaultHooksSeams,
    vercelCatalogSeams,
  ];
  for (const seam of seams) {
    const original = { ...seam };
    afterAll(() => {
      Object.assign(seam, original);
    });
  }
  const originalCatalog = installEmbeddedCatalogFixture();
  afterAll(() => {
    Object.assign(embeddedCatalogSeams, originalCatalog);
  });
  vercelCatalogSeams.providers = () => embeddedCatalogSeams.bundledProviders;
  Object.assign(connectionSeams, {
    listConnections,
    listIntegrations: vi.fn().mockResolvedValue([]),
  });
  Object.assign(useOnlineSeams, { useOnline: () => online.value });
  Object.assign(settingsSeams, { shouldAutoConnect: vi.fn(() => true) });
  beforeEach(() => {
    online.value = true;
    const session = { principalId: "prn_op" };
    const vault = { items: [], tomb: "personal", status: "unlocked" };
    Object.assign(identityHookSeams, { useIdentitySession: () => session });
    Object.assign(vaultHooksSeams, { useVault: () => vault });
    embeddedCatalogSeams.bundledProviders = CONNECTIONS_CATALOG;
    listConnections.mockResolvedValue([]);
    setVercelConnectAuth({ token: "test_token" });
    window.history.replaceState({}, "", "/connections");
  });
  afterEach(() => {
    cleanup();
    clearNotices();
    setVercelConnectAuth(null);
    vi.clearAllMocks();
    embeddedCatalogSeams.bundledProviders = originalCatalog.bundledProviders;
  });
  return { online, listConnections };
}
