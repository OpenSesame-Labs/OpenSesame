import type { JsonObject } from "@opensesame/os-domain";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { backupSeams } from "./backup.js";
import { connectionSeams } from "./connections.js";
import { loadGithubAppPresenceState } from "./github-app-presence.js";
import {
  type AppInstallAccount,
  githubAppRepoSeams,
  listGithubAppInstallationRepos,
} from "./github-app-repos.js";

for (const seams of [backupSeams, connectionSeams, githubAppRepoSeams]) {
  const original = { ...seams };
  afterEach(() => {
    Object.assign(seams, original);
  });
}

describe("loadGithubAppPresenceState", () => {
  beforeEach(() => {
    for (const name of ["localStorage", "sessionStorage"]) {
      vi.stubGlobal(name, {
        getItem: () => null,
        setItem: () => {},
        removeItem: () => {},
        clear: () => {},
        key: () => null,
        length: 0,
      });
    }
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("returns Host install accounts, permissions, and backup for the connector page", async () => {
    Object.assign(connectionSeams, {
      listIntegrations: vi.fn(async () => [
        {
          id: "int-1",
          key: "github",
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
    Object.assign(backupSeams, {
      listGithubInstallations: vi.fn(async () => [
        {
          id: "55",
          accountLogin: "ship-it-org",
          accountType: "Organization",
          targetType: "Organization",
          repositorySelection: "all",
          permissions: [
            { name: "contents", access: "write" },
            { name: "metadata", access: "read" },
          ],
          repositories: ["ship-it-org/passwords"],
        },
      ]),
      getBackupStatus: vi.fn(async () => ({
        target: {
          kind: "github_app",
          integrationId: "int-1",
          installationId: "55",
          owner: "ship-it-org",
          repo: "passwords",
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
    const state = await loadGithubAppPresenceState("");
    expect(state.appName).toBe("OpenSesame");
    expect(state.htmlUrl).toBe("https://github.com/apps/opensesame");
    expect(state.backupRepo).toBe("ship-it-org/passwords");
    const permissions = [
      { name: "contents", access: "write" },
      { name: "metadata", access: "read" },
    ];
    expect(state.installs).toEqual([
      {
        id: "55",
        accountLogin: "ship-it-org",
        accountType: "Organization",
        repositorySelection: "all",
        permissions,
        repositories: ["ship-it-org/passwords"],
      },
    ]);
    expect(state.grantedPermissions).toEqual(permissions);
    expect(state.requestedPermissions.map((row) => row.name)).toContain(
      "contents",
    );
  });

  it("does not report a Git remote as a GitHub App repository", async () => {
    Object.assign(connectionSeams, { listIntegrations: vi.fn(async () => []) });
    Object.assign(backupSeams, {
      getBackupStatus: vi.fn(async () => ({
        target: {
          kind: "git_remote",
          owner: "ship-it-org",
          repo: "passwords",
          enabled: true,
        },
        pendingEvents: 0,
      })),
    });
    expect((await loadGithubAppPresenceState("")).backupRepo).toBeNull();
  });
});

function repository(name: string, isPrivate = true) {
  return {
    fullName: `octocat/${name}`,
    name,
    private: isPrivate,
    defaultBranch: "main",
  };
}

function list(
  payload: JsonObject | null,
  status = 200,
  extra?: AppInstallAccount,
) {
  const installs: AppInstallAccount[] = [
    { installationId: "99", accountLogin: "octocat", accountType: "User" },
  ];
  if (extra) installs.push(extra);
  githubAppRepoSeams.credentials = () =>
    payload === null ? null : { appId: "1", pem: "PEM", installs };
  githubAppRepoSeams.postRelay =
    payload === null
      ? vi.fn()
      : vi.fn(async () => ({
          ok: status === 200,
          status,
          payload,
        }));
  return listGithubAppInstallationRepos();
}

it("returns every private install repository from the configured operation port", async () => {
  const repositories = Array.from({ length: 120 }, (_, index) =>
    repository(`repo-${index + 1}`),
  );
  const listed = await list({ repositories });
  expect(listed.error).toBeNull();
  expect(listed.repositories).toHaveLength(120);
  expect(listed.repositories[0]?.fullName).toBe("octocat/repo-1");
  expect(listed.repositories[119]?.fullName).toBe("octocat/repo-120");
});

it("drops public repositories from the install list", async () => {
  const listed = await list({
    repositories: [
      repository("private-vault"),
      repository("public-site", false),
    ],
  });
  expect(listed.error).toBeNull();
  expect(listed.repositories.map((row) => row.fullName)).toEqual([
    "octocat/private-vault",
  ]);
});

it("surfaces an operation failure instead of an empty success", async () => {
  const listed = await list(
    { message: "Resource not accessible by integration" },
    403,
  );
  expect(listed.repositories).toEqual([]);
  expect(listed.error).toBe("Resource not accessible by integration");
});

it("asks for an unlocked vault when App credentials are missing", async () => {
  const listed = await list(null);
  expect(listed.repositories).toEqual([]);
  expect(listed.error).toMatch(/Unlock the vault/u);
  expect(githubAppRepoSeams.postRelay).not.toHaveBeenCalled();
});

it("keeps an error when one install fails beside a successful list", async () => {
  const listed = await list(
    {
      repositories: [{ ...repository("vault"), installationId: "99" }],
      error: "Resource not accessible by integration",
    },
    200,
    { installationId: "88", accountLogin: "acme", accountType: "Organization" },
  );
  expect(listed.repositories.map((row) => row.fullName)).toEqual([
    "octocat/vault",
  ]);
  expect(listed.error).toBe("Resource not accessible by integration");
});
