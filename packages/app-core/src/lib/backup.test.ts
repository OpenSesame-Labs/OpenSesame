/** @vitest-environment jsdom */
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";
import {
  backupSeams,
  branchForEnvironment,
  filterGithubBackupConnections,
  getBackupStatus,
  githubBackupReturnTo,
  hasCatchingUpBackupTarget,
  hasWorkingBackupTarget,
  installationIdFromLocation,
  newestWorkingBackupSync,
  ownerRepoFromRemote,
  putBackupTarget,
  resyncBackup,
  setBackupTargetEnabled,
} from "./backup.js";
import {
  type LocalBackupTarget,
  clearLocalBackupTarget,
  writeLocalBackupTarget,
} from "./backup-target-local.js";
import { forgetLocalGithubApp } from "./github-app-local.js";
import {
  publishBackupSyncEvent,
  subscribeBackupSyncEvents,
} from "./vault-backup-observer.js";
import { vaultBackupSyncSeams } from "./vault-backup-sync.js";

const originalSync = { ...vaultBackupSyncSeams };
const originalBackup = { ...backupSeams };

function resetSeams() {
  Object.assign(vaultBackupSyncSeams, originalSync);
  Object.assign(backupSeams, originalBackup);
}
beforeEach(() => {
  clearLocalBackupTarget();
  resetSeams();
});
afterEach(resetSeams);

function captureEvents() {
  const events: string[] = [];
  onTestFinished(
    subscribeBackupSyncEvents((event) => events.push(event.reason)),
  );
  return events;
}

function mockSync(commitSha: string, envelope: string) {
  Object.assign(vaultBackupSyncSeams, {
    sealedEnvelopeJson: () => envelope,
    putContents: vi.fn(async () => ({ commitSha })),
  });
}
const repository = { owner: "acme", repo: "vault" };
const installation = { ...repository, installationId: "777" };
const row = (over: Partial<LocalBackupTarget>): LocalBackupTarget => ({
  kind: "github_app",
  providerId: "github",
  connectionId: null,
  integrationId: "",
  ...installation,
  branch: "main",
  enabled: true,
  status: "ready",
  lastCommitSha: null,
  lastSyncedAt: "2026-01-01T00:00:00Z",
  lastError: null,
  config: null,
  pendingEvents: 1,
  ...over,
});
describe("githubBackupReturnTo", () => {
  it("points GitHub App redirects back at this origin's settings route", () => {
    expect(githubBackupReturnTo()).toBe(`${window.location.origin}/settings`);
  });
});

describe("browser-local backup target", () => {
  it("counts a working backup on any target, not only the first row", () => {
    // Gauntlet round 4 (kimi): the storage warning read rows[0] only, so a
    // healthy second target never withdrew a warning that claimed there was
    // "no copy anywhere else yet".
    const offline = (over: Partial<LocalBackupTarget>) =>
      row({
        lastSyncedAt: null,
        lastError: "offline",
        pendingEvents: 3,
        ...over,
      });
    for (const over of [
      {},
      { lastError: null, pendingEvents: 0 },
      { lastSyncedAt: "2026-01-01T00:00:00Z", pendingEvents: 0 },
    ]) {
      writeLocalBackupTarget(offline(over));
      expect(hasWorkingBackupTarget()).toBe(false);
    }
    writeLocalBackupTarget(
      row({
        kind: "git_remote",
        providerId: "git_remote",
        connectionId: "conn_2",
        pendingEvents: 0,
      }),
    );
    expect(hasWorkingBackupTarget()).toBe(true);
  });

  it("tells a healthy target that is merely behind from one that never kept anything", () => {
    // Synced before, error-free, events queued: behind, not broken.
    writeLocalBackupTarget(row({}));
    expect(hasWorkingBackupTarget()).toBe(false);
    expect(hasCatchingUpBackupTarget()).toBe(true);
    // Only a working target's sync says when the vault was last kept.
    expect(newestWorkingBackupSync()).toBeNull();
    writeLocalBackupTarget(row({ pendingEvents: 0 }));
    expect(newestWorkingBackupSync()).toBe("2026-01-01T00:00:00Z");
    writeLocalBackupTarget(
      row({
        kind: "git_remote",
        providerId: "git_remote",
        connectionId: "conn_2",
        lastSyncedAt: "2026-02-01T00:00:00Z",
        pendingEvents: 0,
      }),
    );
    expect(newestWorkingBackupSync()).toBe("2026-02-01T00:00:00Z");
    writeLocalBackupTarget(row({ pendingEvents: 1 }));
    // Never synced, failing, or switched off is not catching up.
    for (const over of [
      { lastSyncedAt: null },
      { lastError: "offline" },
      { enabled: false },
    ]) {
      writeLocalBackupTarget(row(over));
      expect(hasCatchingUpBackupTarget()).toBe(false);
    }
    // Caught up is working, and no longer catching up.
    writeLocalBackupTarget(row({ pendingEvents: 0 }));
    expect(hasWorkingBackupTarget()).toBe(true);
    expect(hasCatchingUpBackupTarget()).toBe(false);
  });

  it("saves a GitHub repository disabled and preserves the switch when edited", async () => {
    const events = captureEvents();
    const saved = await putBackupTarget({ ...installation });
    expect(saved.enabled).toBe(false);
    expect(events).not.toContain("configured");
    await setBackupTargetEnabled(true, "github");
    expect((await putBackupTarget({ repo: "new-vault" })).enabled).toBe(true);
    await setBackupTargetEnabled(false, "github");
    expect((await putBackupTarget({ repo: "other-vault" })).enabled).toBe(
      false,
    );
  });

  it("removes the App's backup configuration when the App is removed", async () => {
    await putBackupTarget({
      ...installation,
      enabled: true,
    });
    forgetLocalGithubApp();
    expect((await getBackupStatus("github")).target).toBeNull();
    await putBackupTarget({
      kind: "git_remote",
      providerId: "github",
      connectionId: "conn_1",
      ...repository,
    });
    forgetLocalGithubApp();
    expect((await getBackupStatus("github")).target?.kind).toBe("git_remote");
  });

  it("does not inherit an enabled git remote when setting up a GitHub App", async () => {
    await putBackupTarget({
      kind: "git_remote",
      providerId: "github",
      connectionId: "old-remote",
      owner: "acme",
      repo: "old",
      enabled: true,
      config: { remoteUrl: "https://github.com/acme/old.git" },
    });
    const app = await putBackupTarget({
      kind: "github_app",
      installationId: "777",
      owner: "acme",
      repo: "new",
    });
    expect(app).toMatchObject({
      kind: "github_app",
      enabled: false,
      connectionId: null,
      config: null,
    });
  });
  it("stores a target on this device and reports it", async () => {
    const target = await putBackupTarget({
      connectionId: "conn_1",
      installationId: "777",
      owner: "acme",
      repo: "opensesame-passwords",
      branch: "main",
      enabled: true,
    });
    expect(target.repo).toBe("opensesame-passwords");
    expect(target.enabled).toBe(true);
    const status = await getBackupStatus();
    expect(status.target?.owner).toBe("acme");
    expect(status.target?.connectionId).toBe("conn_1");
  });

  it("publishes configured when a repo is bound while enabled", async () => {
    const events = captureEvents();
    mockSync("abc", '{"format":"opensesame-offline-backup"}');
    await putBackupTarget({
      installationId: "9",
      ...repository,
      enabled: true,
    });
    expect(events).toContain("configured");
  });

  it("publishes enabled when backup is turned back on", async () => {
    mockSync("def", "{}");
    await putBackupTarget({
      installationId: "9",
      ...repository,
      enabled: false,
    });
    const events = captureEvents();
    await setBackupTargetEnabled(true);
    expect(events).toContain("enabled");
  });

  it("manual resync invokes the backup seam", async () => {
    const sync = vi.fn(async () => undefined);
    Object.assign(backupSeams, { resyncBackup: sync });
    await resyncBackup();
    expect(sync).toHaveBeenCalled();
  });

  it("maps remotes and environments to owner/repo/branch", () => {
    for (const remote of [
      "https://github.com/acme/opensesame-passwords.git",
      "acme/opensesame-passwords",
    ]) {
      expect(ownerRepoFromRemote(remote)).toEqual({
        owner: "acme",
        repo: "opensesame-passwords",
      });
    }
    expect(ownerRepoFromRemote("https://github.com/acme")).toBeNull();
    expect(branchForEnvironment("production")).toBe("env/production");
    expect(branchForEnvironment("development")).toBe("env/development");
  });

  it("rejects remotes with query, fragment, or whitespace", () => {
    for (const suffix of ["", ".git"]) {
      expect(
        ownerRepoFromRemote("https://github.com/acme/repo" + suffix),
      ).toEqual({ owner: "acme", repo: "repo" });
    }
    for (const path of [
      "acme/repo?tab=readme",
      "acme/repo#readme",
      "acme/re po",
      "ac me/repo",
    ]) {
      expect(ownerRepoFromRemote("https://github.com/" + path)).toBeNull();
    }
    expect(branchForEnvironment("development")).toBe("env/development");
  });

  it("lists only active GitHub connections for recoverability", () => {
    expect(
      filterGithubBackupConnections([
        { providerId: "github", status: "active" },
        { providerId: "github", status: "needs_reauth" },
        { providerId: "gitlab", status: "active" },
      ]),
    ).toEqual([{ providerId: "github", status: "active" }]);
  });

  it("reads installation id from the return location", () => {
    expect(installationIdFromLocation("?installation_id=42")).toBe("42");
    expect(installationIdFromLocation("installationId=7")).toBe("7");
    expect(installationIdFromLocation("")).toBeNull();
  });
});

describe("backup sync event bus", () => {
  it("notifies subscribers for webhook nudges", () => {
    const seen = captureEvents();
    mockSync("w", "{}");
    // No target → runSync no-ops after publish
    publishBackupSyncEvent("webhook");
    expect(seen).toEqual(["webhook"]);
  });
});
