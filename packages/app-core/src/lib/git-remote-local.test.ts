/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import {
  listLocalGitConnections,
  revokeLocalGitConnection,
} from "./connections-local-git.js";
import {
  readDeviceRows,
  readDeviceSecrets,
  writeDeviceRows,
  writeDeviceSecrets,
} from "./device-connector-records.js";
import {
  forgetAllLocalGitRemotes,
  forgetLocalGitRemote,
  getLocalGitRemote,
  hasLocalGitRemotes,
  rememberLocalGitRemote,
} from "./git-remote-local.js";
import {
  bindHistoryConnection,
  isHistorySelected,
  loadHistorySelections,
  toggleHistoryProvider,
} from "./history-backups.js";
import { loadSettings, saveSettings } from "./settings.js";
import { vaultStore } from "./vault/store.js";

function workRemote() {
  return rememberLocalGitRemote({
    displayName: "Work forge",
    configuration: {
      remote_url: "git@forge.example:team/store.git",
      auth_mode: "ssh_agent",
    },
  });
}

function tokenRemote(displayName = "Token remote") {
  return rememberLocalGitRemote({
    displayName,
    configuration: {
      remote_url: "https://git.example/a.git",
      auth_mode: "https_token",
      token: "glpat-secret",
    },
  });
}

function unlockedVault() {
  vi.spyOn(vaultStore, "isUnlocked").mockReturnValue(true);
  vi.spyOn(vaultStore, "addItems").mockResolvedValue(undefined);
  return vi.spyOn(vaultStore, "trashItem").mockResolvedValue(undefined);
}

afterEach(async () => {
  vi.spyOn(vaultStore, "isUnlocked").mockReturnValue(true);
  vi.spyOn(vaultStore, "trashItem").mockResolvedValue(undefined);
  await forgetAllLocalGitRemotes();
  vi.restoreAllMocks();
});

describe("git-remote-local", () => {
  it("stores public remote metadata without secrets and synthesizes a connection", async () => {
    vi.spyOn(vaultStore, "isUnlocked").mockReturnValue(false);

    const remote = await workRemote();

    expect(remote.secretItemId).toBeNull();
    expect(hasLocalGitRemotes()).toBe(true);
    const connection = listLocalGitConnections()[0];
    expect(connection?.providerId).toBe("git");
    expect(connection?.accountLabel).toBe("git@forge.example:team/store.git");
    expect(connection?.displayName).toBe("Work forge");
    expect(await forgetLocalGitRemote(remote.id)).toBe(true);
    expect(hasLocalGitRemotes()).toBe(false);
  });

  it("forgets both public and sealed remotes and trashes only the sealed secret", async () => {
    const trash = unlockedVault();
    await workRemote();
    const sealed = await tokenRemote();
    expect(listLocalGitConnections()).toHaveLength(2);
    await forgetAllLocalGitRemotes();
    expect(trash).toHaveBeenCalledExactlyOnceWith(sealed.secretItemId);
    expect(hasLocalGitRemotes()).toBe(false);
  });

  it("refuses to seal credentials when the vault is locked", async () => {
    vi.spyOn(vaultStore, "isUnlocked").mockReturnValue(false);
    await expect(tokenRemote()).rejects.toThrow(/Unlock the vault/);
  });

  it("trashes the sealed secret when forgetting an unlocked remote", async () => {
    const trashItem = unlockedVault();
    vi.spyOn(vaultStore, "addItems").mockImplementation(async (items) => {
      expect(items).toHaveLength(1);
      return undefined;
    });

    const remote = await tokenRemote();
    expect(remote.secretItemId).toEqual(expect.any(String));
    expect(await forgetLocalGitRemote(remote.id)).toBe(true);
    expect(trashItem).toHaveBeenCalledWith(remote.secretItemId);
    expect(hasLocalGitRemotes()).toBe(false);
  });

  it("refuses to forget a sealed remote while the vault is locked", async () => {
    unlockedVault();
    const remote = await tokenRemote();
    vi.spyOn(vaultStore, "isUnlocked").mockReturnValue(false);
    await expect(forgetLocalGitRemote(remote.id)).rejects.toThrow(
      /Unlock the vault/,
    );
    expect(hasLocalGitRemotes()).toBe(true);
    vi.spyOn(vaultStore, "isUnlocked").mockReturnValue(true);
    vi.spyOn(vaultStore, "trashItem").mockResolvedValue(undefined);
    await forgetLocalGitRemote(remote.id);
  });

  it("deletes the device-connector token copy and refuses an unknown id", async () => {
    unlockedVault();
    const remote = await tokenRemote("Mirrored forge");
    writeDeviceRows([
      {
        connectionId: remote.id,
        providerId: "git",
        displayName: "Mirrored forge",
        scopes: [],
        fields: {},
        createdAt: remote.createdAt,
        updatedAt: remote.updatedAt,
      },
    ]);
    writeDeviceSecrets({ [remote.id]: { token: "glpat-secret" } });
    expect(await revokeLocalGitConnection(remote.id)).toMatchObject({
      revoked: true,
    });
    expect(readDeviceRows().some((row) => row.connectionId === remote.id)).toBe(
      false,
    );
    expect(readDeviceSecrets()[remote.id]).toBeUndefined();
    expect(await revokeLocalGitConnection(remote.id)).toBeNull();
  });

  it("revokes the remote and its history binding together", async () => {
    const historyId = () =>
      loadHistorySelections().find((row) => row.providerId === "github")
        ?.connectionId;
    const original = loadSettings();
    onTestFinished(() => saveSettings(original));
    vi.spyOn(vaultStore, "isUnlocked").mockReturnValue(false);
    const remote = await workRemote();
    // A fresh profile already selects GitHub. Start the binding from an explicit selection.
    if (isHistorySelected("github")) await toggleHistoryProvider("github");
    expect(isHistorySelected("github")).toBe(false);
    await toggleHistoryProvider("github");
    expect(isHistorySelected("github")).toBe(true);
    bindHistoryConnection("github", remote.id);
    expect(historyId()).toBe(remote.id);

    expect(await revokeLocalGitConnection(remote.id)).toEqual({
      revoked: true,
      providerRevocation: "unsupported",
    });
    expect(getLocalGitRemote(remote.id)).toBeNull();
    expect(historyId()).toBeUndefined();
  });
});
