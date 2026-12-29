/** @vitest-environment jsdom */

import { backupSeams } from "@opensesame/app-core/lib/backup.js";
import { githubAppRepoSeams } from "@opensesame/app-core/lib/github-app-repos.js";
import { DEFAULT_PASSWORD_REPO_NAME } from "@opensesame/app-core/lib/github-history.js";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  GithubBackupField,
  existingRepo,
  repoNameFromSlug,
  resolveBackupSlug,
  sanitizeRepoSlug,
} from "./GithubBackupRepo.js";
import { makeConnection } from "./section-fixtures.test-support.js";

const originalBackup = { ...backupSeams };
const originalAppRepos = { ...githubAppRepoSeams };

const getBackupStatus = vi.fn();
const putBackupTarget = vi.fn();
const postRelay = vi.fn();

const connection = makeConnection({
  connectionId: "con_gh",
  connectionRef: "connref_gh",
  integrationId: "int_gh",
  requestedScopes: [],
  grantedScopes: [],
  expiresAt: null,
  refreshable: false,
  maxInvokeLevel: 1,
});

const install = {
  installationId: "99",
  accountLogin: "octocat",
  accountType: "User",
};
const target = {
  kind: "github_app",
  integrationId: "int_gh",
  installationId: "99",
  owner: "octocat",
  repo: "secrets",
  branch: "main",
  enabled: true,
  status: "ok",
  lastCommitSha: null,
  lastSyncedAt: null,
  lastError: null,
};
function repository(name: string) {
  return {
    fullName: `octocat/${name}`,
    name,
    private: true,
    defaultBranch: "main",
  };
}
function listRepos(names: string[]) {
  const repositories = names.map(repository);
  postRelay.mockImplementation(
    async (path: string, body?: { name?: string }) => ({
      ok: true,
      status: 200,
      payload:
        path === "/api/github-app/installation-repos"
          ? { repositories }
          : {
              repository: repository(body?.name ?? DEFAULT_PASSWORD_REPO_NAME),
            },
    }),
  );
}

beforeEach(() => {
  Object.assign(backupSeams, { getBackupStatus, putBackupTarget });
  Object.assign(githubAppRepoSeams, {
    credentials: () => ({ appId: "1", pem: "PEM", installs: [install] }),
    postRelay,
  });
  getBackupStatus.mockResolvedValue({ target: null, pendingEvents: 0 });
  putBackupTarget.mockImplementation(
    async (body: { owner: string; repo: string }) => ({
      ...target,
      owner: body.owner,
      repo: body.repo,
    }),
  );
  listRepos(["secrets", "vault"]);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  Object.assign(backupSeams, originalBackup);
  Object.assign(githubAppRepoSeams, originalAppRepos);
});

function field(source = connection, onReady = vi.fn()) {
  return (
    <GithubBackupField
      connection={source}
      online
      onFlash={vi.fn()}
      onReady={onReady}
    />
  );
}

async function clearField() {
  render(field());
  const input = await screen.findByTestId("github-repo-input");
  // Wait for the initial list before editing the loaded draft.
  await waitFor(() =>
    expect(screen.getByTestId("github-repo-refresh")).toHaveProperty(
      "disabled",
      false,
    ),
  );
  await userEvent.clear(input);
  return input;
}

async function showList() {
  await userEvent.click(await screen.findByTestId("github-repo-toggle"));
  return screen.findByTestId("github-repo-list");
}

async function expectBound() {
  expect(
    (await screen.findByTestId("github-backup-repo")).textContent,
  ).toContain("octocat/secrets");
}

it("lists existing repositories in the combobox", async () => {
  render(field());
  const list = await showList();
  await waitFor(() => {
    expect(list.textContent).toContain("octocat/secrets");
    expect(list.textContent).toContain("octocat/vault");
  });
});

it.each([
  ["binds a repository chosen from the list", null],
  [
    "lets the App bind a repository already used by a Git remote",
    {
      kind: "git_remote",
      connectionId: "remote_gh",
      owner: "octocat",
      repo: "secrets",
      enabled: true,
    },
  ],
] as const)("%s", async (_title, current) => {
  getBackupStatus.mockResolvedValue({ target: current, pendingEvents: 0 });
  const onReady = vi.fn();
  render(field(connection, onReady));
  await waitFor(() => expect(onReady).toHaveBeenCalledWith(false));
  expect(screen.queryByTestId("github-backup-repo")).toBeNull();
  const list = await showList();
  expect(list.textContent).toContain("octocat/secrets");
  await userEvent.click(
    screen.getByRole("option", { name: "octocat/secrets" }),
  );
  await waitFor(() =>
    expect(putBackupTarget).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "github_app",
        owner: "octocat",
        repo: "secrets",
      }),
    ),
  );
  await expectBound();
});

it("creates a typed repository name in the same field", async () => {
  const input = await clearField();
  await userEvent.type(input, "octocat/my-backup");
  await userEvent.keyboard("{Enter}");
  await waitFor(() =>
    expect(postRelay).toHaveBeenCalledWith(
      "/api/github-app/create-repo",
      expect.objectContaining({ name: "my-backup" }),
    ),
  );
  await waitFor(() =>
    expect(putBackupTarget).toHaveBeenCalledWith(
      expect.objectContaining({ owner: "octocat", repo: "my-backup" }),
    ),
  );
});

it("seeds install repositories when the App list is empty", async () => {
  listRepos([]);
  render(
    <GithubBackupField
      connection={connection}
      online
      onFlash={vi.fn()}
      seedAccounts={[install]}
      seedRepos={["octocat/from-install"]}
    />,
  );
  const list = await showList();
  await waitFor(() =>
    expect(list.textContent).toContain("octocat/from-install"),
  );
});

it("opens the bound repository for editing", async () => {
  getBackupStatus.mockResolvedValue({ target, pendingEvents: 0 });
  render(field());
  await expectBound();
  await userEvent.click(screen.getByTestId("github-repo-edit"));
  expect(await screen.findByTestId("github-repo-input")).toBeTruthy();
});

it("keeps only characters a repository name can hold", () => {
  expect(sanitizeRepoSlug("bad name!")).toBe("badname");
  expect(sanitizeRepoSlug(".hidden")).toBe("hidden");
  expect(sanitizeRepoSlug("octocat/my repo.git")).toBe("octocat/myrepo");
  expect(repoNameFromSlug("octocat/secrets")).toBe("secrets");
  expect(repoNameFromSlug("trailing.git")).toBeNull();
  expect(existingRepo("secrets", ["octocat/secrets", "hub/other"])).toBe(
    "octocat/secrets",
  );
  expect(existingRepo("missing", ["octocat/secrets"])).toBeNull();
  expect(
    resolveBackupSlug(
      "evil/not-mine",
      [],
      [{ installationId: "1", accountLogin: "octocat", accountType: "User" }],
    ).kind,
  ).toBe("invalid");
});
