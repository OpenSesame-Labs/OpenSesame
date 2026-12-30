/** @vitest-environment jsdom */

import type { Provider } from "@opensesame/app-core/lib/connections.js";
import { localGitToConnection } from "@opensesame/app-core/lib/connections-local-git.js";
import { catalogProvider } from "@opensesame/app-core/lib/connector-catalog.js";
import { listDeviceConnections } from "@opensesame/app-core/lib/device-connectors.js";
import { getBundledProviders } from "@opensesame/app-core/lib/embedded-catalog.js";
import { kvForgetAll } from "@opensesame/app-core/lib/kv.js";
import { linearApiSeams } from "@opensesame/app-core/lib/linear-http.js";
import { bindNativeOAuthBrowserPort } from "@opensesame/app-core/lib/native-oauth-browser-port.js";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  connectorIntegration,
  installConnectorIntegration,
} from "./connect/native-connector-integration.test-support.js";
import { gitProvider } from "./embedded-catalog.test-support.js";
import { settingsPage } from "./SettingsPage.roads.test-support.js";
import { declareConnectionsTutorial } from "./tutorial.test-support.js";

// The connector settings page mounts guide targets `connectors.external`
// contributes (`connections.back`, `connections.authorize`,
// `connections.revoke`); these cases describe a deployment that approved it.
declareConnectionsTutorial();

describe("ConnectorSettingsPage git", () => {
  afterEach(cleanup);
  it("shows the git connect ceremony when the provider is unconfigured", () => {
    render(settingsPage(gitProvider("git", "Git (any remote)")));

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
      settingsPage(gitProvider("git", "Git (any remote)"), { connection }),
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
    render(settingsPage(linear(), { onChanged }));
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

describe("ConnectorSettingsPage Codeberg", () => {
  installConnectorIntegration();

  function codebergPage() {
    const provider = catalogProvider("codeberg");
    if (!provider) throw new Error("Codeberg catalog row required");
    return settingsPage(provider, { path: "/" });
  }

  it("offers Codeberg's actual provider auth without legacy backup controls requiring other credentials", () => {
    connectorIntegration();
    render(codebergPage());
    expect(screen.getByRole("region", { name: "Connector" })).toBeTruthy();
    expect(screen.queryByTestId("forge-backup-sync")).toBeNull();
    expect(
      screen.getByRole("button", { name: "Sign in to Codeberg" }),
    ).toBeTruthy();
  });
  it("keeps Cancel sign-in when the saved view re-renders during pending authorization", async () => {
    const fixture = connectorIntegration();
    fixture.route.respond = () => new Promise<Response>(() => {});
    const cancelAuthorization = vi.fn();
    const releasePort = bindNativeOAuthBrowserPort({
      redirectUri: "https://selfhost.example/auth/native-connector.html",
      navigate: () => undefined,
      scrubCallback: () => undefined,
      prepareAuthorization: () => cancelAuthorization,
      authorize: () => new Promise<string>(() => {}),
      cancelAuthorization,
    });
    try {
      const page = codebergPage();
      const view = render(page);
      await userEvent.type(
        screen.getByLabelText("Codeberg public client ID"),
        "codeberg-public-client",
      );
      await userEvent.click(
        screen.getByRole("button", { name: "Sign in to Codeberg" }),
      );
      await screen.findByRole("button", { name: "Cancel sign-in" });
      view.rerender(page);
      const cancel = screen.getByRole("button", { name: "Cancel sign-in" });
      await userEvent.click(cancel);
      expect(cancelAuthorization).toHaveBeenCalledOnce();
    } finally {
      releasePort();
    }
  });
});
