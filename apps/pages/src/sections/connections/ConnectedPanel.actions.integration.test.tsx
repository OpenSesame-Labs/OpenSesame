/** @vitest-environment jsdom */
import type {
  Connection,
  Provider,
} from "@opensesame/app-core/lib/connections.js";
import { catalogProvider } from "@opensesame/app-core/lib/connector-catalog.js";
import {
  deviceConnection,
  listDeviceConnections,
} from "@opensesame/app-core/lib/device-connectors.js";
import { saveModelFixture } from "@opensesame/app-core/lib/hosted-model.test-support.js";
import {
  readNativeConnector,
  updateNativeConnector,
} from "@opensesame/app-core/lib/native-connector-store.js";
import { configureNativeLocalInstance } from "@opensesame/app-core/lib/native-local-instance.js";
import { catalogTileNote } from "@opensesame/app-core/lib/vercel-connect-catalog.js";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { describe, expect, it } from "vitest";
import { ContextMenuLayer } from "../../components/context-menu/ContextMenuLayer.js";
import { closeContextMenu } from "../../components/context-menu/menu-model.js";
import { ConnectedPanel } from "./ConnectedPanel.js";
import {
  connectorIntegration,
  installConnectorIntegration,
  integrationProvider,
} from "./connect/native-connector-integration.test-support.js";
import { declareConnectionsTutorial } from "./tutorial.test-support.js";

declareConnectionsTutorial();
installConnectorIntegration();

function panel(connections: Connection[], providers: Provider[] = []) {
  return (
    <ConnectedPanel
      connections={connections}
      providers={providers}
      loading={false}
      setupRequired={false}
    />
  );
}

it("offers the verified built-in instance menu even when its provider is absent from the curated catalog", async () => {
  const fixture = connectorIntegration();
  fixture.replies.push({
    body: {
      data: {
        entity_id: "entity-real",
        display_name: "Browser account",
        policies: ["default"],
        ttl: 3600,
        renewable: false,
      },
    },
  });
  const saved = await configureNativeLocalInstance({
    providerId: "vault",
    displayName: "HashiCorp Vault",
    icon: "",
    endpoint: "https://vault.example.test",
    namespace: "",
    apiKey: "token-real",
  });
  const verified = deviceConnection(saved.connectionId);
  if (!verified) throw new Error("Verified Vault instance required");
  const legacy = {
    ...verified,
    connectionId: "legacy-saved-only",
    displayName: "Saved Vault configuration",
  };
  render(
    <MemoryRouter initialEntries={["/connections"]}>
      <Routes>
        <Route path="/connections" element={panel([legacy, verified])} />
        <Route
          path="/connections/vault/:connectionId"
          element={<h1>Verify or remove this Vault connection</h1>}
        />
      </Routes>
      <ContextMenuLayer />
    </MemoryRouter>,
  );
  expect(
    screen.getByRole("link", {
      name: "Settings for Saved Vault configuration",
    }),
  ).toBeTruthy();
  const actions = screen.getByRole("button", {
    name: "Actions for HashiCorp Vault",
  });
  expect(actions.tabIndex).toBe(0);
  expect(screen.getAllByRole("button", { name: /^Actions for/ })).toHaveLength(
    1,
  );
  await userEvent.click(actions);
  for (const name of ["Configure connection", "Remove connection…"]) {
    expect(screen.getByRole("menuitem", { name })).toBeTruthy();
  }
  await userEvent.click(screen.getByRole("menuitem", { name: "Check access" }));
  expect(
    await screen.findByRole("heading", {
      name: "Verify or remove this Vault connection",
    }),
  ).toBeTruthy();
  expect(fixture.requests).toHaveLength(1);
  closeContextMenu();
});

function verifiedPanel(id: string, provider: Provider, label: string) {
  const connection = listDeviceConnections().find(
    (row) => row.connectionId === id,
  );
  if (!connection)
    throw new Error(`Missing projected ${provider.id} connection`);
  expect(connection.status).toBe("active");
  expect(catalogTileNote(provider, connection)).toEqual({
    label,
    tone: "chip--ok",
  });
  render(<MemoryRouter>{panel([connection], [provider])}</MemoryRouter>);
  const section = screen
    .getByRole("heading", { name: "Connected" })
    .closest("section");
  if (!section) throw new Error("Missing Connected section");
  const connected = within(section);
  expect(connected.getByRole("img", { name: label })).toBeTruthy();
  return connected;
}

describe("ConnectedPanel with a verified model key", () => {
  it("labels a verified Google Wallet key as connected, not unchecked local configuration", async () => {
    const fixture = connectorIntegration();
    const id = await saveModelFixture("google-wallet");
    const provider = catalogProvider("google-wallet");
    if (!provider) throw new Error("Missing Google Wallet provider");
    const connected = verifiedPanel(id, provider, "Connected");
    expect(
      connected.getByText("Connection verified on this device."),
    ).toBeTruthy();
    expect(connected.queryByRole("img", { name: "Configured" })).toBeNull();
    expect(connected.queryByText(/provider access was not checked/)).toBeNull();
    expect(fixture.requests).toHaveLength(0);
  });
});

const classification = {
  publicParameters: ["token_endpoint", "resource"],
  privateCredentials: ["api_key"],
};

async function oidcGoogleDrive() {
  const id = await saveModelFixture("google-drive");
  const scopes = ["openid", "email"];
  const saved = readNativeConnector(id);
  if (!saved) throw new Error("Missing Google Drive native record");
  await updateNativeConnector(id, saved, classification, (record) => {
    record.configuration.method = "oauth";
    record.configuration.parameters = {
      token_endpoint: "https://oauth2.googleapis.com/token",
      resource: "https://www.googleapis.com/oauth2/v3/userinfo",
    };
    record.configuration.requestedScopes = { user: [...scopes] };
    const grant = record.privateState.grants.app;
    if (!grant) throw new Error("Missing Google Drive grant");
    record.privateState.grants = {
      user: {
        ...grant,
        actor: "user",
        kind: "oauth",
        scopes: [...scopes],
      },
    };
    record.runtime.grants = record.runtime.grants.map((metadata) => ({
      ...metadata,
      actor: "user",
      permissionState: "known",
      grantedScopes: [...scopes],
    }));
    record.runtime.identity = {
      id: "google-account",
      label: "Google account",
      kind: "account",
      assurance: "credential-valid",
    };
    return record;
  });
  const changed = readNativeConnector(id);
  if (!changed) throw new Error("Missing changed Google Drive record");
  await updateNativeConnector(id, changed, classification, (record) => {
    record.privateState.verification = {
      fingerprint: record.configuration.fingerprint,
      verifiedAt: 100,
      kind: "provider",
    };
    record.runtime.verifiedAt = 100;
    record.runtime.grants = record.runtime.grants.map((grant) => ({
      ...grant,
      needsReauth: false,
    }));
    return record;
  });
  expect(readNativeConnector(id)?.status).toBe("connected");
  return id;
}

it("labels an OIDC-only Google Drive proof without claiming Drive access", async () => {
  const fixture = connectorIntegration();
  const id = await oidcGoogleDrive();
  const provider = integrationProvider("google-drive");
  const connected = verifiedPanel(id, provider, "Account verified");
  expect(
    connected.getByText(
      "Google account verified; Drive access was not checked.",
    ),
  ).toBeTruthy();
  expect(connected.queryByRole("img", { name: "Connected" })).toBeNull();
  expect(fixture.requests).toHaveLength(0);
});
