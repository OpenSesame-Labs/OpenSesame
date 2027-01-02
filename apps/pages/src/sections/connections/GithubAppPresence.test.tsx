import { backupSeams } from "@opensesame/app-core/lib/backup.js";
import { connectionSeams } from "@opensesame/app-core/lib/connections.js";
import {
  type LocalGithubApp,
  rememberLocalGithubApp,
} from "@opensesame/app-core/lib/github-app-local.js";
import { forgetLocalGithubApp } from "@opensesame/app-core/lib/github-app-manifest.js";
import {
  EMPTY_GITHUB_SNAPSHOT,
  type GithubInstallationSnapshot,
} from "@opensesame/app-core/lib/github-installation-access.js";
import { localStore } from "@opensesame/app-core/ports.js";
import { memoryStorage } from "@opensesame/app-core/test-host.js";
/** @vitest-environment jsdom */
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { vaultHooksSeams } from "../../lib/vault/hooks.js";
import { GithubAppForgetButton } from "./GithubAppConfigRows.js";
import { GithubAppPresence } from "./GithubAppPresence.js";
import {
  GithubCardDetails,
  githubInstallationSeams,
} from "./GithubInstallationPanel.js";
import { makeConnection } from "./section-fixtures.test-support.js";

const PUBLIC_KEY = "opensesame.github-app.public";

describe("GithubAppPresence", () => {
  const originalBackup = { ...backupSeams };
  const originalConnections = { ...connectionSeams };

  beforeEach(() => {
    vi.stubGlobal("localStorage", memoryStorage());
    vi.stubGlobal("sessionStorage", memoryStorage());
    Object.assign(backupSeams, {
      listGithubInstallations: vi.fn(async () => [
        {
          id: "4242",
          accountLogin: "acme-corp",
          accountType: "Organization",
          targetType: "Organization",
          repositorySelection: "selected",
          permissions: [
            { name: "contents", access: "write" },
            { name: "metadata", access: "read" },
          ],
          repositories: ["acme-corp/vault"],
        },
      ]),
      getBackupStatus: vi.fn(async () => ({
        target: {
          kind: "github_app",
          integrationId: "int-gh",
          installationId: "4242",
          owner: "acme-corp",
          repo: "vault",
          branch: "main",
          enabled: true,
          status: "ok",
          lastCommitSha: null,
          lastSyncedAt: null,
          lastError: null,
        },
        pendingEvents: 0,
      })),
    });
    Object.assign(connectionSeams, {
      listIntegrations: vi.fn(async () => [
        {
          id: "int-gh",
          key: "github-oauth",
          providerId: "github",
          displayName: "OpenSesame",
          source: "organization",
          enabled: true,
          configured: true,
          scopes: [],
          githubAppHtmlUrl: "https://github.com/apps/opensesame",
        },
      ]),
    });
  });

  afterEach(() => {
    cleanup();
    Object.assign(backupSeams, originalBackup);
    Object.assign(connectionSeams, originalConnections);
    vi.unstubAllGlobals();
  });

  const app: LocalGithubApp = {
    id: "123",
    key: "github-oauth",
    displayName: "OpenSesame",
    htmlUrl: "https://github.com/apps/opensesame",
    ownerLogin: null,
    ownerType: null,
    installedByLogin: null,
    installations: [],
  };
  const owner = { ownerLogin: "Tyler-R-Kendrick", ownerType: "User" };
  const claimed = {
    ...app,
    ...owner,
    id: "4997182",
    displayName: "OpenSesame Local",
    htmlUrl: "https://github.com/apps/opensesame-local",
  };
  function installation(id: string, accountLogin: string) {
    return { id, accountLogin, accountType: "Organization" };
  }
  function saveApp(record: LocalGithubApp) {
    localStore().setItem(PUBLIC_KEY, JSON.stringify(record));
  }
  function expectBackupRepo() {
    return waitFor(() => {
      expect(screen.getByTestId("github-backup-repo").textContent).toContain(
        "acme-corp/vault",
      );
    });
  }

  it("shows Host install config: name, account, permissions, repository", async () => {
    render(<GithubAppPresence />);
    await waitFor(() => {
      expect(screen.getByTestId("github-app-install").textContent).toContain(
        "acme-corp",
      );
    });
    expect(screen.getByTestId("github-app-name").textContent).toContain(
      "OpenSesame",
    );
    expect(screen.getByTestId("github-app-install").textContent).toContain(
      "Organization",
    );
    expect(screen.getByTestId("github-app-install").textContent).toContain(
      "repos selected",
    );
    await expectBackupRepo();
    expect(screen.getByTestId("github-app-granted").textContent).toContain(
      "contents",
    );
    expect(screen.getByTestId("github-app-repos").textContent).toContain(
      "acme-corp/vault",
    );
  });

  it("unlocks the repository field for editing", async () => {
    const onFlash = vi.fn();
    saveApp({
      ...app,
      ownerLogin: "acme-corp",
      ownerType: "Organization",
      installations: [installation("4242", "acme-corp")],
    });
    render(<GithubAppPresence online onFlash={onFlash} />);
    await expectBackupRepo();
    expect(screen.queryByLabelText("Repository")).toBeNull();
    await userEvent.click(screen.getByTestId("github-repo-edit"));
    const input = await screen.findByTestId("github-repo-input");
    expect(input).toHaveProperty("disabled", false);
  });

  function renderLocal(record?: LocalGithubApp) {
    Object.assign(connectionSeams, {
      listIntegrations: vi.fn(async () => []),
    });
    Object.assign(backupSeams, {
      listGithubInstallations: vi.fn(async () => []),
      getBackupStatus: vi.fn(async () => ({ target: null, pendingEvents: 0 })),
    });
    if (record) saveApp(record);
    render(<GithubAppPresence />);
  }
  function expectOwner() {
    return waitFor(() => {
      expect(screen.getByTestId("github-app-owner").textContent).toContain(
        "Tyler-R-Kendrick",
      );
    });
  }

  it("shows local App registrant when stored", async () => {
    renderLocal({
      ...app,
      ...owner,
      installations: [installation("999", "real-org")],
    });
    await expectOwner();
    expect(screen.getByTestId("github-app-install").textContent).toContain(
      "real-org",
    );
  });
  // A guest's App now lives in that guest's own vault, and its claim is
  // covered by github-app-registration.test.ts. Here the claim's publication
  // lands after an empty mount.
  it("shows the registrant when a claim finishes after empty mount", async () => {
    renderLocal();
    expect(screen.queryByTestId("github-app-presence")).toBeNull();
    rememberLocalGithubApp(claimed);
    await expectOwner();
  });

  it("clears the registrant when Remove forgets the local App", async () => {
    renderLocal(claimed);
    await expectOwner();
    // Forget control lives next to the connector title on SettingsPage.
    forgetLocalGithubApp();
    await waitFor(() => {
      expect(screen.queryByTestId("github-app-presence")).toBeNull();
    });
    expect(localStore().getItem(PUBLIC_KEY)).toBeNull();
  });

  it("warns when the App is stored without a registrant", async () => {
    renderLocal(app);
    await waitFor(() => {
      expect(
        screen.getByTestId("github-app-owner-missing").textContent,
      ).toContain("unknown");
    });
  });
});

describe("GitHub App remove control", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    vi.unstubAllGlobals();
  });
  it.each([
    ["does not delete the sealed key when confirmation is declined", false],
    ["forgets the local App after explicit confirmation", true],
  ] as const)("%s", async (_, accepted) => {
    const forget = vi.fn();
    const confirm = vi.fn(() => accepted);
    vi.stubGlobal("confirm", confirm);
    render(<GithubAppForgetButton forget={forget} />);
    await userEvent.click(
      screen.getByRole("button", {
        name: "Remove GitHub App from this device",
      }),
    );
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(forget).toHaveBeenCalledTimes(Number(accepted));
  });
});

describe("GitHub installation snapshot", () => {
  const access = { load: vi.fn(), ensure: vi.fn(), should: vi.fn() };
  const seams = { ...githubInstallationSeams };
  const vaultHooks = { ...vaultHooksSeams };

  beforeEach(() => {
    Object.assign(githubInstallationSeams, access);
    // SAFETY: the card reads only `tomb` from the vault state, which this fixture state carries.
    vaultHooksSeams.useVault = () => ({ tomb: "tomb" }) as never;
  });

  afterEach(() => {
    cleanup();
    Object.assign(githubInstallationSeams, seams);
    Object.assign(vaultHooksSeams, vaultHooks);
    vi.clearAllMocks();
  });

  it("contains a rejected snapshot instead of leaking an unhandled rejection", async () => {
    access.load.mockRejectedValue(new Error("vault locked"));
    const view = render(<GithubCardDetails connection={makeConnection()} />);
    await vi.waitFor(() => expect(access.load).toHaveBeenCalledTimes(1));
    await Promise.resolve();
    // The failed snapshot draws no rows and raises no unhandled rejection.
    expect(view.container.textContent).toBe("");
  });

  it("reports a snapshot failure through the card flash instead of rejecting", async () => {
    access.load.mockRejectedValue(new Error("vault locked"));
    const onFlash = vi.fn();
    render(
      <GithubCardDetails connection={makeConnection()} onFlash={onFlash} />,
    );
    await vi.waitFor(() =>
      expect(onFlash).toHaveBeenCalledWith({
        tone: "err",
        text: "vault locked",
      }),
    );
  });

  it("does not mint a grant after the card unmounts while loading", async () => {
    let finish: (value: GithubInstallationSnapshot) => void = () => {};
    access.load.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    access.should.mockReturnValue(true);
    const view = render(<GithubCardDetails connection={makeConnection()} />);
    view.unmount();
    finish({ ...EMPTY_GITHUB_SNAPSHOT, ownerId: "owner" });
    await Promise.resolve();
    expect(access.ensure).not.toHaveBeenCalled();
  });
});
