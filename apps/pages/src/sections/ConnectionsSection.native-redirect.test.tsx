/** @vitest-environment jsdom */
import { readDeviceRows } from "@opensesame/app-core/lib/device-connector-records.js";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { expectInTray } from "../components/tray.test-support.js";
import {
  connectorIntegration,
  installConnectorIntegration,
} from "./connections/connect/native-connector-integration.test-support.js";
import {
  installPersonalConnections,
  makeConnection,
  renderAt,
} from "./connections/section-fixtures.test-support.js";
import { declareConnectionsTutorial } from "./connections/tutorial.test-support.js";

declareConnectionsTutorial();
installConnectorIntegration();
const { online, listConnections } = installPersonalConnections();

describe("ConnectionsSection deeper branches", () => {
  it("renders the offline note and disables reload", async () => {
    online.value = false;
    renderAt("/connections");
    await expectInTray(
      "Reconnect to the internet to view or change connections.",
    );
    expect(
      screen
        .getByRole("button", { name: "Reload connections" })
        .hasAttribute("disabled"),
    ).toBe(true);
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
    await userEvent.click(
      screen.getByRole("radio", { name: "Personal access token" }),
    );
    expect(
      await screen.findByLabelText("GitHub personal access token"),
    ).toBeTruthy();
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
      await userEvent.click(
        await screen.findByRole("radio", { name: "Personal access token" }),
      );
      expect(
        await screen.findByLabelText("GitHub personal access token"),
      ).toBeTruthy();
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
