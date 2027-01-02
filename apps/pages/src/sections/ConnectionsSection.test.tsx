/** @vitest-environment jsdom */

import {
  ConnectionsError,
  connectionSeams,
} from "@opensesame/app-core/lib/connections.js";
import { readDeviceRows } from "@opensesame/app-core/lib/device-connector-records.js";
import { embeddedCatalogSeams } from "@opensesame/app-core/lib/embedded-catalog.js";
import * as githubInstallation from "@opensesame/app-core/lib/github-installation-access.js";
import { readNativeConnector } from "@opensesame/app-core/lib/native-connector-store.js";
import { listNotices } from "@opensesame/app-core/lib/notices.js";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type TestContext, beforeEach, describe, expect, it, vi } from "vitest";
import { identityHookSeams } from "../bindings/identity.js";
import { passkeyCeremonyNoteSeams } from "../components/PasskeyCeremonyNote.js";
import { expectInTray } from "../components/tray.test-support.js";
import { standInPrompt } from "../lib/command-bar/search.test-support.js";
import { vaultHooksSeams } from "../lib/vault/hooks.js";
import {
  connectorIntegration,
  installConnectorIntegration,
} from "./connections/connect/native-connector-integration.test-support.js";
import {
  CONNECTIONS_CATALOG as catalog,
  installPersonalConnections,
  makeConnection,
  renderAt,
} from "./connections/section-fixtures.test-support.js";
import { declareConnectionsTutorial } from "./connections/tutorial.test-support.js";

declareConnectionsTutorial();
installConnectorIntegration();
const { online, listConnections } = installPersonalConnections();

const actions = {
  createConnection: vi.fn(),
  authorizeConnection: vi.fn(),
  awaitConsent: vi.fn(),
  revokeConnection: vi.fn(),
  setConnectionCredential: vi.fn(),
  setConnectionConfiguration: vi.fn(),
  openConsentPopup: vi.fn(() => null),
  startGithubAppRegistration: vi.fn(),
  submitGithubAppManifest: vi.fn(),
};
function mockPage({ onTestFinished }: TestContext) {
  for (const seam of [
    identityHookSeams,
    vaultHooksSeams,
    connectionSeams,
    passkeyCeremonyNoteSeams,
  ]) {
    const original = { ...seam };
    onTestFinished(() => {
      Object.assign(seam, original);
    });
  }
  const connect = vi.fn();
  Object.assign(identityHookSeams, {
    useConnect: () => ({ connect, connecting: false, error: null }),
  });
  const addItems = vi.fn().mockResolvedValue(undefined);
  const saveItem = vi.fn().mockResolvedValue(undefined);
  Object.assign(vaultHooksSeams, {
    useVaultStore: () => ({ addItems, saveItem }),
  });
  Object.assign(connectionSeams, actions);
  Object.assign(passkeyCeremonyNoteSeams, {
    PasskeyCeremonyNote: () => null,
  });
  vi.spyOn(
    githubInstallation,
    "loadGithubInstallationSnapshot",
  ).mockResolvedValue({ ...githubInstallation.EMPTY_GITHUB_SNAPSHOT });
  vi.spyOn(githubInstallation, "shouldEnsureGithubAccessGrant").mockReturnValue(
    false,
  );
  vi.spyOn(githubInstallation, "ensureGithubAccessGrant").mockResolvedValue([]);
}
const button = (name: string | RegExp) => screen.getByRole("button", { name });
async function selectPersonalToken(radio?: HTMLElement) {
  await userEvent.click(
    radio ??
      (await screen.findByRole("radio", { name: "Personal access token" })),
  );
  return screen.findByLabelText("GitHub personal access token");
}

describe("ConnectionsSection gallery", () => {
  let prompt: ReturnType<typeof standInPrompt>;
  beforeEach((context) => {
    mockPage(context);
    prompt = standInPrompt();
    return prompt.stop;
  });

  it("renders the catalog as one auth-method-tagged list", async () => {
    renderAt("/connections");
    expect(
      await screen.findByRole("heading", { name: "Connections" }),
    ).toBeTruthy();
    for (const name of ["GitHub", "Linear", "Vercel"])
      expect(screen.getAllByText(name).length).toBeGreaterThan(0);
    expect(screen.queryByText("Vaultwarden")).toBeNull();
    expect(screen.queryByText("Better Auth")).toBeNull();
    expect(
      document.querySelector("#catalog-github-tags")?.textContent,
    ).toContain("OAuth");
    expect(screen.queryByText("Password managers")).toBeNull();
    expect(
      screen.queryByRole("switch", { name: /Enable Plain storage/i }),
    ).toBeNull();
  });

  it("filters the catalog by the prompt's words and clears it", async () => {
    const { container } = renderAt("/connections");
    await screen.findByText("Linear");
    // No key or field of its own: the catalog is searched in the prompt.
    expect(screen.queryByLabelText("Search connectors")).toBeNull();
    act(() => prompt.type("/? linear"));
    // SAFETY: fixture constructed in this test matches the declared contract.
    const grid = container.querySelector(".conn-grid") as HTMLElement;
    expect(within(grid).getByText("Linear")).toBeTruthy();
    expect(container.querySelectorAll(".conn-tile").length).toBe(1);
    act(() => prompt.type("/? zzzz"));
    expect(screen.getByText("No matching connectors")).toBeTruthy();
    await userEvent.click(button(/Clear search/i));
    // Featured rows and deduplicated API families also return after clearing.
    // fal.ai, Higgsfield, Obsidian and Polar are catalog rows, which this
    // fixture's catalog does not hold, so the page draws none of them.
    expect(Array.from(grid.children, (tile) => tile.id).join(" ")).toBe(
      "catalog-aws catalog-azure-sm catalog-cloudflare catalog-gcp catalog-github catalog-google catalog-linear catalog-microsoft catalog-vercel",
    );
  });
  it("does not report an unreachable Host as a notification", async () => {
    listConnections.mockRejectedValue(
      new ConnectionsError(0, "unreachable", "fetch failed"),
    );
    renderAt("/connections");
    await waitFor(() => {
      expect(screen.getAllByText("GitHub").length).toBeGreaterThan(0);
    });
    expect(
      listNotices().find((n) => n.id === "connections-load"),
    ).toBeUndefined();
    expect(screen.queryByText(/Host API/i)).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("warns when connection sealing is unavailable", async () => {
    const keyed = [
      { ...catalog[1], missingConfig: ["OPENSESAME_CONNECTION_KEY"] },
    ];
    embeddedCatalogSeams.bundledProviders = keyed;
    renderAt("/connections");
    await expectInTray(
      "Ask your administrator to finish setup before saving a connection.",
    );
  });

  it("lists unfinished connections under Needs attention", async () => {
    listConnections.mockResolvedValue([
      makeConnection({ status: "pending", displayName: "GitHub work" }),
    ]);
    renderAt("/connections");
    expect(
      await screen.findByRole("heading", { name: "Needs attention" }),
    ).toBeTruthy();
    expect(screen.getAllByText("GitHub work").length).toBeGreaterThan(0);
    // The sentence shows in both the inbox and the connected list.
    expect(
      screen.getAllByText(/Created, but nobody has approved it yet/).length,
    ).toBeGreaterThanOrEqual(1);
    // Repair happens in place now: the primary finishes the authorization
    // here, and only the quiet Details link goes to the connector page.
    expect(button(/Finish authorization/i)).toBeTruthy();
    expect(screen.getByRole("link", { name: /Details/i })).toBeTruthy();
  });

  it("shows managed connections with a status sentence", async () => {
    listConnections.mockResolvedValue([makeConnection()]);
    renderAt("/connections");
    expect(await screen.findByText(/Authorized as octocat/)).toBeTruthy();
    expect(
      screen.getByRole("link", { name: /Settings for GitHub/i }),
    ).toBeTruthy();
  });
});

describe("ConnectionsSection connector page", () => {
  beforeEach((context) => {
    mockPage(context);
    window.history.replaceState({}, "", "/connections/github");
  });

  async function verifyPersonalToken() {
    renderAt("/connections/github");
    await userEvent.type(await selectPersonalToken(), "private-browser-token");
    await userEvent.click(button("Verify and connect GitHub"));
  }

  it("reports an unknown connector", async () => {
    renderAt("/connections/nope");
    expect(await screen.findByText("Connector not found")).toBeTruthy();
  });

  it("verifies a GitHub personal token from the connector page without provisioning an App", async () => {
    const fixture = connectorIntegration();
    fixture.replies.push({ body: { id: 123, login: "octocat", type: "User" } });
    await verifyPersonalToken();
    await waitFor(() => expect(readDeviceRows()).toHaveLength(1));
    const saved = readDeviceRows()[0];
    if (!saved) throw new Error("Expected verified GitHub connector");
    expect(readNativeConnector(saved.connectionId)).toMatchObject({
      status: "connected",
      identity: { id: "123", label: "octocat" },
    });
    expect(fixture.requests[0]?.url).toBe("https://api.github.com/user");
    expect(actions.submitGithubAppManifest).not.toHaveBeenCalled();
    expect(actions.startGithubAppRegistration).not.toHaveBeenCalled();
  });

  it("reports GitHub token refusal without saving a connection", async () => {
    const fixture = connectorIntegration();
    fixture.replies.push({ status: 401, body: { message: "Bad credentials" } });
    await verifyPersonalToken();
    expect(
      await screen.findAllByRole("img", {
        name: /Provider authorization was refused/,
      }),
    ).toBeTruthy();
    expect(readDeviceRows()).toEqual([]);
    expect(actions.startGithubAppRegistration).not.toHaveBeenCalled();
  });

  it("opens Better Auth shared configuration without the legacy unsupported refusal", async () => {
    renderAt("/connections/better-auth");
    await screen.findByRole("heading", { name: "Better Auth" });
    expect(screen.getByLabelText("Auth API base URL")).toBeTruthy();
    expect(screen.getByLabelText("Protocol")).toBeTruthy();
    expect(screen.getByLabelText("Allowed browser origin")).toHaveProperty(
      "readOnly",
      true,
    );
    expect(button("Save identity connection")).toBeTruthy();
    expect(
      screen.queryByText(
        /OpenSesame has no browser connection for Better Auth/,
      ),
    ).toBeNull();
    expect(screen.queryByLabelText(/^API key/)).toBeNull();
    await userEvent.type(
      screen.getByLabelText("Auth API base URL"),
      "https://auth.example.com/api/auth",
    );
    expect(screen.getByLabelText("Auth API base URL")).toHaveProperty(
      "value",
      "https://auth.example.com/api/auth",
    );
    expect(actions.createConnection).not.toHaveBeenCalled();
    expect(actions.setConnectionConfiguration).not.toHaveBeenCalled();
    expect(actions.setConnectionCredential).not.toHaveBeenCalled();
    expect(actions.authorizeConnection).not.toHaveBeenCalled();
  });
});

describe("ConnectionsSection remaining branches", () => {
  beforeEach(mockPage);
  it("describes a broken connection with its status detail", async () => {
    listConnections.mockResolvedValue([
      makeConnection({
        connectionId: "con_err",
        displayName: "Broken one",
        status: "error",
        statusDetail: "The provider returned an error.",
      }),
    ]);
    renderAt("/connections");
    expect(
      await screen.findAllByText("The provider returned an error."),
    ).not.toHaveLength(0);
  });
});

describe("ConnectionsSection deeper branches", () => {
  it("renders the offline note and disables reload", async () => {
    online.value = false;
    renderAt("/connections");
    await expectInTray(
      "Reconnect to the internet to view or change connections.",
    );
    expect(button("Reload connections").hasAttribute("disabled")).toBe(true);
  });

  it("shows sentences for reauth and expired connections", async () => {
    listConnections.mockResolvedValue([
      makeConnection({
        connectionId: "con_reauth",
        displayName: "Reauth me",
        status: "needs_reauth",
        statusDetail: "Renewal refused by GitHub.",
      }),
      makeConnection({
        connectionId: "con_expired",
        displayName: "Expired one",
        status: "expired",
        refreshable: false,
      }),
    ]);
    renderAt("/connections");
    // The sentence shows in both the inbox and the services list.
    expect(
      (await screen.findAllByText("Renewal refused by GitHub.")).length,
    ).toBeGreaterThan(0);
    expect(
      screen.getAllByText(/The access token expired and there is no refresh/)
        .length,
    ).toBeGreaterThan(0);
  });

  async function openAppRedirect(result: string, notice: string) {
    const fixture = connectorIntegration();
    window.history.replaceState(
      {},
      "",
      `/connections/github?github_app=${result}`,
    );
    renderAt("/connections/github");
    await expectInTray(notice);
    return fixture;
  }

  async function choosePersonalToken() {
    expect(window.location.search).toBe("");
    const radio = screen.getByRole("radio", { name: "Personal access token" });
    expect(await selectPersonalToken(radio)).toBeTruthy();
  }

  it("does not interpret a legacy App error redirect as native token authorization", async () => {
    const name = "GitHub App registration failed.";
    const fixture = await openAppRedirect("error&reason=denied", name);
    expect(screen.getByRole("img", { name })).toBeTruthy();
    await choosePersonalToken();
    expect(fixture.requests).toHaveLength(0);
    expect(readDeviceRows()).toEqual([]);
  });

  it("does not interpret a legacy App success redirect as native token verification", async () => {
    await openAppRedirect(
      "registered",
      "GitHub App registration could not be verified.",
    );
    await choosePersonalToken();
    expect(
      screen.queryByRole("img", {
        name: /GitHub App registered|GitHub App ready|Connected/,
      }),
    ).toBeNull();
    expect(readDeviceRows()).toEqual([]);
  });

  it("keeps native token verification available when a legacy App was registered from this browser", async () => {
    connectorIntegration();
    localStorage.setItem(
      "opensesame.github-app.public",
      JSON.stringify({
        id: "123",
        key: "github-oauth",
        displayName: "Org App",
        htmlUrl: "https://github.com/apps/org-app",
        ownerLogin: "acme",
        ownerType: "Organization",
        installedByLogin: null,
        installations: [],
      }),
    );
    try {
      renderAt("/connections/github");
      expect(await selectPersonalToken()).toBeTruthy();
      expect(screen.queryByTestId("github-app-presence")).toBeNull();
      expect(
        screen.queryByRole("img", { name: "GitHub App ready" }),
      ).toBeNull();
      expect(readDeviceRows()).toEqual([]);
      expect(
        screen.queryByRole("button", { name: /Authorize with GitHub/i }),
      ).toBeNull();
    } finally {
      localStorage.removeItem("opensesame.github-app.public");
    }
  });
});
