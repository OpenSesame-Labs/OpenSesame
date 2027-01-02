import {
  type BackupStatus,
  type BackupTargetView,
  backupSeams,
  deleteBackupTarget,
  putBackupTarget,
  setBackupTargetEnabled,
} from "@opensesame/app-core/lib/backup.js";
import { clearLocalBackupTarget } from "@opensesame/app-core/lib/backup-target-local.js";
import type { Provider } from "@opensesame/app-core/lib/connections.js";
import { isHistorySelected } from "@opensesame/app-core/lib/history-backups.js";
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
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BackupSyncControls } from "./BackupSyncControls.js";
import { gitProvider } from "./embedded-catalog.test-support.js";
import { settingsPage } from "./SettingsPage.roads.test-support.js";
import { declareConnectionsTutorial } from "./tutorial.test-support.js";

const originalBackup = { ...backupSeams };

const repository = { installationId: "99", owner: "acme", repo: "vault" };
const target: BackupTargetView = {
  ...repository,
  kind: "github_app",
  providerId: null,
  connectionId: null,
  integrationId: "int_1",
  branch: "main",
  enabled: true,
  status: "ok",
  lastCommitSha: null,
  lastSyncedAt: null,
  lastError: null,
  config: null,
};
const synced: BackupTargetView = {
  ...target,
  connectionId: "conn_1",
  lastCommitSha: "abc",
  lastSyncedAt: "2026-09-20T12:00:00.000Z",
};

function mockBackup(status: BackupStatus, enabledTarget = target) {
  backupSeams.getBackupStatus = vi.fn(async () => status);
  backupSeams.setBackupTargetEnabled = vi.fn(async (enabled: boolean) => ({
    ...enabledTarget,
    enabled,
  }));
}

afterEach(() => {
  cleanup();
  Object.assign(backupSeams, originalBackup);
});

function selectGithub(selected: boolean) {
  const settings = loadSettings();
  saveSettings({
    ...settings,
    capabilityConnectors: {
      ...settings.capabilityConnectors,
      history: {
        providerId: "github",
        selections: selected ? [{ providerId: "github", group: "git" }] : [],
      },
    },
  });
}

function renderBackupSwitch() {
  const github: Provider = {
    ...gitProvider("github", "GitHub"),
    docsUrl: "https://docs.github.com",
    authKind: "oauth2_authorization_code",
    configured: true,
    egress: {
      scheme: "https",
      authorities: ["api.github.com"],
      pathPrefixes: [],
    },
    operations: [],
  };
  render(settingsPage(github));
  return screen.getByRole("switch", { name: "GitHub backup" });
}

describe("ConnectorSettingsPage backup switch", () => {
  declareConnectionsTutorial();
  beforeEach(({ onTestFinished }) => {
    mockBackup({ target: null, pendingEvents: 0 });
    selectGithub(true);
    onTestFinished(() => {
      stopVaultBackupObserver();
      clearLocalBackupTarget();
      selectGithub(false);
    });
  });

  it("keeps backup off and allows setup when a legacy selection has no repository", async () => {
    const toggle = renderBackupSwitch();
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(toggle.getAttribute("data-guide-targets") ?? "").toContain(
      "connections.github.backup",
    );
    expect(toggle).toHaveProperty("disabled", true);
    expect(screen.getByText("Configure a repository first")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Create GitHub App" }),
    ).toBeTruthy();
    fireEvent.click(toggle);
    expect(isHistorySelected("github")).toBe(true);
    expect(backupSeams.setBackupTargetEnabled).not.toHaveBeenCalled();
  });

  it("enables only after a repository is saved and tracks later changes", async () => {
    Object.assign(backupSeams, originalBackup);
    const toggle = renderBackupSwitch();
    expect(toggle).toHaveProperty("disabled", true);
    await act(async () => {
      await putBackupTarget(repository);
    });
    await waitFor(() => expect(toggle).toHaveProperty("disabled", false));
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(toggle);
    await waitFor(() =>
      expect(toggle.getAttribute("aria-checked")).toBe("true"),
    );
    await act(async () => {
      await setBackupTargetEnabled(false, "github");
    });
    await waitFor(() =>
      expect(toggle.getAttribute("aria-checked")).toBe("false"),
    );
    await act(async () => {
      await deleteBackupTarget("github");
    });
    await waitFor(() => expect(toggle).toHaveProperty("disabled", true));
  });
});

function renderControls(bound = synced, pendingEvents = 2) {
  mockBackup({ target: { ...bound }, pendingEvents }, synced);
  backupSeams.resyncBackup = vi.fn(async () => undefined);
  return render(<BackupSyncControls providerId="github" />);
}

describe("BackupSyncControls", () => {
  it("keeps a Git remote's controls out of the GitHub App summary", async () => {
    const view = renderControls({
      ...synced,
      kind: "git_remote",
      providerId: "github",
    });
    await screen.findByTestId("backup-sync-controls");
    view.rerender(<BackupSyncControls providerId="github" kind="github_app" />);
    expect(screen.queryByTestId("backup-sync-controls")).toBeNull();
    view.rerender(<BackupSyncControls providerId="github" kind="git_remote" />);
    expect(screen.getByTestId("backup-sync-controls")).toBeTruthy();
  });

  it("runs a manual sync when the backup target is enabled", async () => {
    renderControls();
    const sync = await screen.findByRole("button", {
      name: "Sync vault backup now",
    });
    expect(screen.getByText("acme/vault")).toBeTruthy();
    fireEvent.click(sync);
    await waitFor(() => expect(backupSeams.resyncBackup).toHaveBeenCalled());
    expect(await screen.findByRole("img", { name: "Synced" })).toBeTruthy();
  });

  it("surfaces the last sync error on the status mark", async () => {
    const lastError = "GitHub App signing key is not available on this device.";
    renderControls(
      { ...target, providerId: "github", status: "error", lastError },
      1,
    );
    expect(await screen.findByRole("img", { name: lastError })).toBeTruthy();
  });
});

it("offers explicit recovery or initial write without automatically syncing a newly bound App target", async () => {
  renderControls({ ...target, connectionId: "conn_1", status: "pending" });
  const firstWrite = await screen.findByRole("button", {
    name: "Back up this vault and enable automatic backups",
  });
  expect(
    screen.getByRole("button", { name: "Read encrypted vault backup" }),
  ).toBeTruthy();
  expect(
    screen.getByRole("img", { name: "Automatic backups have not started" }),
  ).toBeTruthy();
  expect(
    screen.queryByRole("button", { name: "Sync vault backup now" }),
  ).toBeNull();
  expect(backupSeams.resyncBackup).not.toHaveBeenCalled();
  fireEvent.click(firstWrite);
  await waitFor(() =>
    expect(backupSeams.resyncBackup).toHaveBeenCalledExactlyOnceWith("github"),
  );
});
