import {
  backupSeams,
  putBackupTarget,
} from "@opensesame/app-core/lib/backup.js";
import { clearLocalBackupTarget } from "@opensesame/app-core/lib/backup-target-local.js";
import type { CapabilityConnectorBinding } from "@opensesame/app-core/lib/capabilities.js";
import { installDoublePorts } from "@opensesame/app-core/lib/configuration/doubles/test-support.js";
import {
  isHistorySelected,
  loadHistorySelections,
} from "@opensesame/app-core/lib/history-backups.js";
import {
  loadSettings,
  saveSettings,
} from "@opensesame/app-core/lib/settings.js";
import { stopVaultBackupObserver } from "@opensesame/app-core/lib/vault-backup-observer.js";
/** @vitest-environment jsdom */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProviderTiles } from "./ProviderTiles.js";
import {
  installPanelFixture,
  openConnectorPages,
} from "./settings-panels.test-support.js";

installDoublePorts();
installPanelFixture();

const originalBackup = { ...backupSeams };

const labels = {
  backup_recovery: "Backups",
  password_managers: "Password managers",
  identity: "Identity providers",
};

function renderTiles(...categories: (keyof typeof labels)[]) {
  return render(
    <MemoryRouter>
      {categories.map((category) => (
        <ProviderTiles
          key={category}
          category={category}
          label={labels[category]}
        />
      ))}
    </MemoryRouter>,
  );
}

function githubTarget(enabled: boolean, connectionId: string | null) {
  return {
    kind: "github_app",
    providerId: null,
    connectionId,
    integrationId: "int_1",
    installationId: "99",
    owner: "acme",
    repo: "vault",
    branch: "main",
    enabled,
    status: "ok",
    lastCommitSha: null,
    lastSyncedAt: null,
    lastError: null,
    config: null,
  };
}

function setHistory(history: CapabilityConnectorBinding) {
  const settings = loadSettings();
  saveSettings({
    ...settings,
    capabilityConnectors: { ...settings.capabilityConnectors, history },
  });
}

function selectGithubHistory() {
  setHistory({
    providerId: "github",
    selections: [{ providerId: "github", group: "git" }],
  });
}

afterEach(() => {
  cleanup();
  stopVaultBackupObserver();
  clearLocalBackupTarget();
  Object.assign(backupSeams, originalBackup);
  setHistory({ providerId: "github" });
});

beforeEach(() => {
  Object.assign(backupSeams, {
    getBackupStatus: vi.fn(async () => ({ target: null, pendingEvents: 0 })),
    setBackupTargetEnabled: vi.fn(async (enabled: boolean) =>
      githubTarget(enabled, null),
    ),
  });
  setHistory({
    providerId: "gitlab",
    selections: [
      {
        providerId: "gitlab",
        group: "git",
        connectionId: "conn_gl",
        remote: "https://gitlab.com/acme/vault.git",
      },
    ],
  });
});

describe("ProviderTiles backup target reads", () => {
  it("reads the saved backup target only for the backup group", async () => {
    const status = vi.fn(async () => ({ target: null, pendingEvents: 0 }));
    Object.assign(backupSeams, { getBackupStatus: status });
    renderTiles("password_managers", "identity");
    expect(status).not.toHaveBeenCalled();
    cleanup();
    renderTiles("backup_recovery");
    await waitFor(() => expect(status).toHaveBeenCalled());
  });
});

describe("ProviderTiles backup toggles", () => {
  it("puts a history switch on unbound backup connectors", async () => {
    renderTiles("backup_recovery");
    const toggle = await screen.findByRole("switch", {
      name: "GitLab vault history",
    });
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    expect(screen.getByText("https://gitlab.com/acme/vault.git")).toBeTruthy();
  });

  it("toggles vault history when no saved backup target is bound", async () => {
    renderTiles("backup_recovery");
    fireEvent.click(
      await screen.findByRole("switch", { name: "GitLab vault history" }),
    );
    expect(isHistorySelected("gitlab")).toBe(false);
    fireEvent.click(
      screen.getByRole("switch", { name: "Bitbucket vault history" }),
    );
    expect(
      loadHistorySelections().some((row) => row.providerId === "bitbucket"),
    ).toBe(true);
  });

  it("does not present a legacy GitHub selection as an enabled backup", async () => {
    selectGithubHistory();
    renderTiles("backup_recovery");
    const github = screen.getByRole("switch", { name: "GitHub backup" });
    expect(github.getAttribute("aria-checked")).toBe("false");
    expect(github.getAttribute("data-guide-targets") ?? "").not.toContain(
      "connections.github.backup",
    );
    expect(github).toHaveProperty("disabled", true);
    expect(screen.getByText("Turn on Connections and configure")).toBeTruthy();
    fireEvent.click(github);
    expect(isHistorySelected("github")).toBe(true);
    expect(backupSeams.setBackupTargetEnabled).not.toHaveBeenCalled();
  });

  it("drives the saved target's enable flag for a configured GitHub App", async () => {
    Object.assign(backupSeams, {
      getBackupStatus: vi.fn(async () => ({
        target: githubTarget(true, "conn_gh"),
        pendingEvents: 0,
      })),
    });
    renderTiles("backup_recovery");
    const github = await waitFor(() =>
      screen.getByRole("switch", { name: "GitHub backup" }),
    );
    expect(github.getAttribute("aria-checked")).toBe("true");
    expect(screen.getByText("acme/vault")).toBeTruthy();
    expect(screen.getByText("Turn on Connections and configure")).toBeTruthy();
    fireEvent.click(github);
    await waitFor(() =>
      expect(backupSeams.setBackupTargetEnabled).toHaveBeenCalledWith(
        false,
        "github",
      ),
    );
    await waitFor(() =>
      expect(
        screen
          .getByRole("switch", { name: "GitHub backup" })
          .getAttribute("aria-checked"),
      ).toBe("false"),
    );
  });

  it("updates the tile when a GitHub repository is configured and enabled", async () => {
    Object.assign(backupSeams, originalBackup);
    clearLocalBackupTarget();
    openConnectorPages();
    renderTiles("backup_recovery");
    const toggle = screen.getByRole("switch", { name: "GitHub backup" });
    expect(toggle).toHaveProperty("disabled", true);
    await act(async () => {
      await putBackupTarget({
        installationId: "99",
        owner: "acme",
        repo: "vault",
      });
    });
    await waitFor(() => expect(screen.getByText("acme/vault")).toBeTruthy());
    await waitFor(() => expect(toggle).toHaveProperty("disabled", false));
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(toggle);
    await waitFor(() =>
      expect(toggle.getAttribute("aria-checked")).toBe("true"),
    );
    expect(screen.getByText("Automatic backups have not started")).toBeTruthy();
  });
});

describe("ProviderTiles never link to a page nothing routes", () => {
  it("draws a history road as its switch alone while Connections is off", async () => {
    renderTiles("backup_recovery");
    await screen.findByRole("switch", { name: "GitLab vault history" });
    expect(screen.getByText("GitLab")).toBeTruthy();
    expect(screen.queryAllByRole("link")).toEqual([]);
    expect(
      screen.getByRole("button", { name: /GitHub.*Connections/ }),
    ).toBeTruthy();
    // Nothing interactive wears the link's hover: the linkless face is its own class.
    expect(document.querySelector("span.conn-tile__link")).toBeNull();
    expect(document.querySelector("span.conn-tile__face")).not.toBeNull();
  });

  it("keeps GitHub off without a repository, and links to setup when routed", async () => {
    selectGithubHistory();
    const view = renderTiles("backup_recovery");
    expect(
      screen.getByRole("switch", { name: "GitHub backup" }),
    ).toHaveProperty("disabled", true);
    expect(screen.getByText("Turn on Connections and configure")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: /GitHub.*Connections/ }),
    ).toBeTruthy();
    view.unmount();
    openConnectorPages();
    renderTiles("backup_recovery");
    expect(
      screen.getByRole("link", { name: /GitHub/ }).getAttribute("href"),
    ).toBe("/settings/connections/github");
    expect(
      screen.getByRole("switch", { name: "GitHub backup" }),
    ).toHaveProperty("disabled", true);
  });

  it("draws no tile for a connector whose only road is its page", () => {
    renderTiles("password_managers", "identity");
    expect(screen.queryAllByRole("listitem")).toEqual([]);
  });

  it("links each tile to its page once Connections routes them", async () => {
    openConnectorPages();
    renderTiles("backup_recovery", "password_managers");
    await screen.findByRole("switch", { name: "GitLab vault history" });
    const hrefs = screen
      .getAllByRole("link")
      .map((link) => link.getAttribute("href"));
    expect(hrefs).toContain("/settings/connections/gitlab");
    expect(hrefs).toContain("/settings/connections/1password");
  });
});
