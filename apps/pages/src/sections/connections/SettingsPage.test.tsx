import type { Provider } from "@opensesame/app-core/lib/connections.js";
import { localGitToConnection } from "@opensesame/app-core/lib/connections-local-git.js";
import { listDeviceConnections } from "@opensesame/app-core/lib/device-connectors.js";
import { getBundledProviders } from "@opensesame/app-core/lib/embedded-catalog.js";
import { kvForgetAll } from "@opensesame/app-core/lib/kv.js";
import { linearApiSeams } from "@opensesame/app-core/lib/linear-http.js";
/** @vitest-environment jsdom */
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installConnectorIntegration } from "./connect/native-connector-integration.test-support.js";
import { ConnectorSettingsPage } from "./SettingsPage.js";
import { declareConnectionsTutorial } from "./tutorial.test-support.js";

afterEach(() => {
  cleanup();
});

// The connector settings page mounts guide targets `connectors.external`
// contributes (`connections.back`, `connections.authorize`,
// `connections.revoke`); these cases describe a deployment that approved it.
declareConnectionsTutorial();

function gitProvider(): Provider {
  return {
    id: "git",
    displayName: "Git (any remote)",
    category: "backup_recovery",
    docsUrl: "https://git-scm.com/docs/gitcredentials",
    authKind: "configuration",
    supportsRefresh: false,
    configured: false,
    autoConfigurable: false,
    missingConfig: [],
    callbackUrl: null,
    scopes: [],
    egress: { scheme: "https", authorities: [], pathPrefixes: [] },
    operations: ["git.fetch", "git.push"],
    configurationFields: [],
  };
}

describe("ConnectorSettingsPage git", () => {
  it("shows the git connect ceremony when the provider is unconfigured", () => {
    render(
      <MemoryRouter initialEntries={["/settings/connections/git"]}>
        <ConnectorSettingsPage
          provider={gitProvider()}
          providerId="git"
          connection={null}
          connections={[]}
          loading={false}
          online
          canConfigure
          configureHint=""
          flash={null}
          rememberOffer={null}
          onFlash={vi.fn()}
          onRememberOffer={vi.fn()}
          onChanged={vi.fn()}
        />
      </MemoryRouter>,
    );

    expect(screen.getByRole("heading", { name: "Connect" })).toBeTruthy();
    expect(screen.getByLabelText(/Remote URL/i)).toBeTruthy();
    expect(screen.getByText(/HTTPS token/i)).toBeTruthy();
    expect(screen.queryByText(/connects over OAuth/i)).toBeNull();
  });

  it("offers Add another when a single git remote is already connected", () => {
    const connection = localGitToConnection({
      id: "git_local_abc",
      displayName: "Work forge",
      remoteUrl: "git@forge.example:team/store.git",
      authMode: "ssh_agent",
      username: null,
      secretItemId: null,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    });
    render(
      <MemoryRouter initialEntries={["/settings/connections/git"]}>
        <ConnectorSettingsPage
          provider={gitProvider()}
          providerId="git"
          connection={connection}
          connections={[connection]}
          loading={false}
          online
          canConfigure
          configureHint=""
          flash={null}
          rememberOffer={null}
          onFlash={vi.fn()}
          onRememberOffer={vi.fn()}
          onChanged={vi.fn()}
        />
      </MemoryRouter>,
    );

    expect(screen.getByText("Add another authorization")).toBeTruthy();
  });
});

describe("ConnectorSettingsPage linear", () => {
  installConnectorIntegration();

  const originalFetch = linearApiSeams.fetch;
  const account = {
    data: {
      viewer: {
        id: "person-1",
        name: "Verified person",
        email: "p@example.test",
      },
      organization: {
        id: "workspace-1",
        name: "Verified workspace",
        urlKey: "w",
      },
      teams: { nodes: [{ id: "team-1", name: "Engineering", key: "ENG" }] },
    },
  };

  beforeEach(() => kvForgetAll());
  afterEach(() => {
    linearApiSeams.fetch = originalFetch;
    kvForgetAll();
  });

  function linear(): Provider {
    const found = getBundledProviders().find((row) => row.id === "linear");
    if (!found) throw new Error("Linear is not bundled");
    return found;
  }

  it("adds Linear from Settings through the advanced API-key road", async () => {
    linearApiSeams.fetch = vi.fn(
      async () => new Response(JSON.stringify(account), { status: 200 }),
    );
    const onChanged = vi.fn();
    render(
      <MemoryRouter initialEntries={["/settings/connections/linear"]}>
        <ConnectorSettingsPage
          provider={linear()}
          providerId="linear"
          connection={null}
          connections={[]}
          loading={false}
          online
          canConfigure
          configureHint=""
          flash={null}
          rememberOffer={null}
          onFlash={vi.fn()}
          onRememberOffer={vi.fn()}
          onChanged={onChanged}
        />
      </MemoryRouter>,
    );
    await userEvent.click(
      screen.getByText("Advanced: existing OAuth app or API key"),
    );
    await userEvent.click(
      screen.getByRole("radio", { name: "Bring Your Own" }),
    );
    await userEvent.click(screen.getByRole("radio", { name: "API key" }));
    await userEvent.type(
      screen.getByLabelText("Linear API key"),
      "lin_api_test-only",
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Verify and connect Linear" }),
    );
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(listDeviceConnections()).toEqual([
      expect.objectContaining({ providerId: "linear", status: "active" }),
    ]);
  });
});
