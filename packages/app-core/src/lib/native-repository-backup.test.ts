import { createItem } from "@opensesame/vault-core";
import { describe, expect, it } from "vitest";
import {
  DEVICE_CONNECTOR_KEYS,
  readDeviceRows,
} from "./device-connector-records.js";
import { kvFileName, kvFlush, kvForgetFiles, kvHydrate } from "./kv.js";
import { configureNativeApiConnector } from "./native-api-connectors.js";
import { openNativeBitbucketBackup } from "./native-bitbucket-backup.js";
import * as bitbucket from "./native-bitbucket-backup.test-support.js";
import { configureNativeBrowserOAuthConnector } from "./native-browser-oauth-connectors.js";
import { openNativeCodebergBackup } from "./native-codeberg-backup.js";
import * as codeberg from "./native-codeberg-backup.test-support.js";
import {
  loadNativeConnectorRecord,
  readNativeConnector,
} from "./native-connector-store.js";
import { openNativeGithubBackup } from "./native-github-backup.js";
import * as github from "./native-github-backup.test-support.js";
import { configureNativeGithubPersonal } from "./native-github-personal.js";
import { openNativeGitlabBackup } from "./native-gitlab-backup.js";
import * as gitlab from "./native-gitlab-backup.test-support.js";
import { repositoryBackup } from "./native-repository-backup.test-support.js";
import { backUpVaultToSecretBackend } from "./secret-backends/backup-transfer.js";
import { vaultStore } from "./vault/store.js";

const malformed = ["path", "encoding", "size", "ciphertext", "large", "ref"];
const statuses = [401, 403, 404, 409, 422, 429, 500];
type Backup = ReturnType<typeof repositoryBackup>;
function editFields(
  { connectionId }: { connectionId: string },
  revision = readNativeConnector(connectionId)?.revision,
) {
  return {
    connectionId,
    revision,
    displayName: "Changed backup token connection",
  };
}
type ApiFixture = Awaited<
  ReturnType<
    | typeof gitlab.nativeGitlabBackupFixture
    | typeof bitbucket.nativeBitbucketBackupFixture
  >
>;
async function editApi(fixture: ApiFixture) {
  fixture.state.hold = "";
  await configureNativeApiConnector(
    { ...fixture.draft, ...editFields(fixture.saved) },
    fixture.transport,
  );
}
function badReceipt(title: string, { current, open }: Backup) {
  it(title, async () => {
    const fixture = current();
    const handle = await open();
    fixture.state.corrupt = "write";
    await expect(
      backUpVaultToSecretBackend(handle, "Bad write receipt"),
    ).rejects.toMatchObject({ code: "response" });
    expect(fixture.state.files.size).toBe(1);
  });
}
function checkFiles(
  requests: ReturnType<Backup["current"]>["state"]["requests"],
  path: string,
  method: "POST" | "PUT",
  field: "sha" | "last_commit_id",
) {
  const reads = requests.filter(
    (row) => row.url.includes(path) && row.url.includes("?ref="),
  );
  for (const read of reads) expect(read.url).toMatch(/\?ref=[a-f0-9]{40}$/);
  const creates = requests.filter(
    (row) =>
      row.method === method && (method === "PUT" || row.url.includes(path)),
  );
  expect(creates).toHaveLength(1);
  expect(JSON.parse(creates[0].body)).not.toHaveProperty(field);
}
const restoreCase =
  "uses actual Contents/ref TLS requests and independently decrypts ciphertext, then restores into a separate passkey vault";
describe("GitLab", () => {
  const repository = repositoryBackup({
    name: "Gitlab",
    fixture: gitlab.nativeGitlabBackupFixture,
    connect: openNativeGitlabBackup,
    target: gitlab.gitlabBackupTarget,
    token: gitlab.gitlabBackupToken,
    corruptions: ["digest", ...malformed, "commit", "last"],
    statuses: [400, ...statuses],
    edit: editApi,
  });
  const { current, open, restore, conflict } = repository;
  it(restoreCase, async () => {
    const { state } = current();
    const id = await restore();
    const blob = state.files.get(id);
    expect(blob?.lastCommit).toMatch(/^[a-f0-9]{40}$/);
    const paths = state.requests.map((row) => row.url);
    expect(
      paths.some((path) => path.includes("/branches/backup%2Fencrypted")),
    ).toBe(true);
    checkFiles(state.requests, "/repository/files/", "POST", "last_commit_id");
    expect(paths).toContain("/api/v4/user");
  });

  it("performs explicit last-commit CAS updates and refuses stale revisions, race conflicts and create collisions", async () => {
    const { state } = current();
    const previous = await conflict("last_commit_id");
    const puts = state.requests.filter((row) => row.method === "PUT");
    expect(JSON.parse(puts[0]?.body ?? "{}").last_commit_id).toBe(previous);
  });

  badReceipt(
    "rejects a mismatched bare file_path/branch write reply",
    repository,
  );
  it("does not report success if a concurrent branch update replaced the written ciphertext before immutable readback", async () => {
    const { state } = current();
    const handle = await open();
    state.afterWriteRace = true;
    await expect(
      backUpVaultToSecretBackend(handle, "Racing receipt"),
    ).rejects.toThrow();
    expect(state.requests.at(-1)?.url).toMatch(/\?ref=[a-f0-9]{40}$/);
  });
});
describe("Bitbucket", () => {
  const parameters = (url: string) =>
    new URL(url, "https://api.bitbucket.org").searchParams;
  const repository = repositoryBackup({
    name: "Bitbucket",
    fixture: bitbucket.nativeBitbucketBackupFixture,
    connect: openNativeBitbucketBackup,
    target: bitbucket.bitbucketBackupTarget,
    token: bitbucket.bitbucketBackupToken,
    corruptions: ["path", "size", "ciphertext", "large", "ref", "link"],
    statuses: [400, ...statuses],
    edit: editApi,
  });
  const { current, open, restore, conflict } = repository;
  it(restoreCase, async () => {
    const { state, saved } = current();
    const id = await restore();
    const blob = state.files.get(id);
    expect(blob?.lastCommit).toMatch(/^[a-f0-9]{40}$/);
    const paths = state.requests.map((row) => row.url);
    expect(
      paths.some((path) => path.includes("/refs/branches/backup%2Fencrypted")),
    ).toBe(true);
    const creates = state.requests.filter((row) => row.method === "POST");
    expect(creates).toHaveLength(1);
    const query = parameters(creates[0].url);
    expect(query.get("parents")).toMatch(/^[a-f0-9]{40}$/);
    expect(query.get("branch")).toBe(bitbucket.bitbucketBackupTarget.branch);
    expect(
      [...new URLSearchParams(creates[0]?.body)].map(([name]) => name),
    ).toEqual([`/${id}`]);
    expect(paths).toContain("/2.0/user");
    expect(readNativeConnector(saved.connectionId)?.configuration.method).toBe(
      "api-key",
    );
  });
  it("performs documented branch-parent CAS updates and rejects stale heads, concurrent409 and create collisions", async () => {
    const { state } = current();
    const previous = await conflict("commit");
    const writes = state.requests.filter((row) => row.method === "POST");
    expect(writes).toHaveLength(3);
    expect(parameters(writes[1].url).get("parents")).toBe(previous);
  });
  badReceipt("rejects an invalid Source API201 commit reply", repository);
  it("reads the immutable write receipt and refuses success when common-consumer verification sees replaced ciphertext", async () => {
    const { state } = current();
    const handle = await open();
    state.afterWriteRace = true;
    await expect(
      backUpVaultToSecretBackend(handle, "Immutable receipt"),
    ).rejects.toMatchObject({ code: "response" });
    const reads = state.requests.filter(
      (row) =>
        row.method === "GET" &&
        /\/src\/[a-f0-9]{40}\/backups\//.test(row.url) &&
        !row.url.includes("format=meta"),
    );
    expect(reads).toHaveLength(2);
    expect(reads[0]?.url).not.toContain(state.head);
    expect(reads[1]?.url).toContain(state.head);
  });

  it.each(["account", "project", "ref"])(
    "refuses changed actual %s identity before backup publication",
    async (corrupt) => {
      const fixture = current();
      fixture.state.corrupt = corrupt;
      await expect(open()).rejects.toThrow();
      expect(
        fixture.state.requests.filter((row) => row.method === "POST"),
      ).toEqual([]);
    },
  );
  it("preserves account-only verification with optional blank backup fields", async () => {
    const fixture = current();
    const start = fixture.state.requests.length;
    const record = await configureNativeApiConnector(
      { ...fixture.draft, parameters: {} },
      fixture.transport,
    );
    expect(record.configuration.method).toBe("api-key");
    expect(
      loadNativeConnectorRecord(record.connectionId)?.privateState.grants.app,
    ).toMatchObject({
      kind: "api-key",
      accessToken: bitbucket.bitbucketBackupToken,
      scopes: null,
      targetId: "https://api.bitbucket.org",
    });
    expect(fixture.state.requests.slice(start).map((row) => row.url)).toEqual([
      "/2.0/user",
    ]);
  });
});

const contentErrors = ["sha", ...malformed];
function contentsContract(
  { current, open, restore, conflict }: ReturnType<typeof repositoryBackup>,
  gitBlob: (bytes: Buffer) => string,
  branchPath: string,
  create: "PUT" | "POST",
) {
  it(restoreCase, async () => {
    const { state } = current();
    const id = await restore();
    const blob = state.files.get(id);
    expect(blob && "sha" in blob ? blob.sha : undefined).toBe(
      gitBlob(blob?.bytes ?? Buffer.alloc(0)),
    );
    const paths = state.requests.map((row) => row.url);
    expect(paths.some((path) => path.includes(branchPath))).toBe(true);
    checkFiles(state.requests, "/contents/", create, "sha");
    if ("exchanges" in state) expect(state.exchanges).toBe(1);
  });
  it("performs explicit SHA-CAS updates and refuses stale revisions, race conflicts and create collisions", async () => {
    const { state } = current();
    const previous = await conflict("sha");
    const puts = state.requests.filter((row) => row.method === "PUT");
    expect(JSON.parse(puts[create === "PUT" ? 2 : 0]?.body ?? "{}").sha).toBe(
      previous,
    );
  });

  it("requires a real provider commit receipt before reporting a backup write", async () => {
    const { state } = current();
    const handle = await open();
    await vaultStore.saveItem(createItem("note", "Receipt source"));
    state.corrupt = "write";
    await expect(
      backUpVaultToSecretBackend(handle, "Missing receipt"),
    ).rejects.toMatchObject({ code: "response" });
    expect(state.files.size).toBe(1);
    expect(
      state.requests.filter(
        (row) => row.url.includes("/contents/") && row.method === "GET",
      ),
    ).toHaveLength(0);
  });
}
describe("Codeberg", () => {
  const repository = repositoryBackup({
    name: "Codeberg",
    fixture: codeberg.nativeCodebergBackupFixture,
    connect: openNativeCodebergBackup,
    target: codeberg.codebergBackupTarget,
    token: codeberg.codebergBackupToken,
    corruptions: contentErrors,
    statuses,
    async edit(fixture) {
      await configureNativeBrowserOAuthConnector(
        { ...fixture.draft, ...editFields(fixture.saved) },
        fixture.transport,
      );
    },
  });
  contentsContract(
    repository,
    codeberg.gitBlob,
    "/branches/backup%2Fencrypted",
    "POST",
  );
  const { current, open } = repository;
  it("reads back the returned immutable commit instead of accepting the current branch as a write receipt", async () => {
    const { state } = current();
    const handle = await open();
    state.corrupt = "commit";
    await expect(
      backUpVaultToSecretBackend(handle, "False receipt"),
    ).rejects.toMatchObject({ code: "not-found" });
    expect(state.files.size).toBe(1);
    expect(state.requests.at(-1)?.url).toMatch(/\?ref=f{40}$/);
  });
});
describe("GitHub", () => {
  const token = github.githubBackupToken;
  const repository = repositoryBackup({
    name: "GitHub",
    fixture: github.nativeGithubBackupFixture,
    connect: openNativeGithubBackup,
    target: github.githubBackupTarget,
    token,
    corruptions: contentErrors,
    statuses,
    async edit(fixture) {
      await configureNativeGithubPersonal(
        {
          ...fixture.draft,
          ...editFields(fixture.saved, fixture.saved.revision),
        },
        fixture.transport,
      );
    },
  });
  contentsContract(
    repository,
    github.gitBlob,
    "/git/ref/heads/backup/encrypted",
    "PUT",
  );
  const { current, open } = repository;
  const parameters = {
    backup_owner: "octocat",
    backup_repo: "sealed-vault",
    backup_branch: "backup/encrypted",
  };
  function setTarget(target: typeof parameters) {
    const {
      draft,
      saved: { connectionId, revision },
      transport,
    } = current();
    return configureNativeGithubPersonal(
      { ...draft, connectionId, revision, parameters: target },
      transport,
    );
  }
  it("verifies and durably preserves an explicit target while ending its prior backup owner", async () => {
    const fixture = current();
    const prior = await open();
    const updated = await setTarget(parameters);
    expect(updated.configuration.parameters).toEqual(parameters);
    expect(prior.session.signal?.aborted).toBe(true);
    expect(fixture.state.requests.at(-1)?.url).toBe(
      "/repos/octocat/sealed-vault/git/ref/heads/backup/encrypted",
    );
    expect(updated.grants[0]?.permissionState).toBe("provider-managed");
    await kvFlush();
    kvForgetFiles(new Set(DEVICE_CONNECTOR_KEYS.map(kvFileName)));
    await kvHydrate([...DEVICE_CONNECTOR_KEYS]);
    expect(
      readNativeConnector(updated.connectionId)?.configuration.parameters,
    ).toEqual(parameters);
    expect(JSON.stringify(readDeviceRows())).not.toContain(token);
    expect([...fixture.local.files.values()].join()).not.toContain(token);
  });
  type InvalidTarget = Record<string, string>;
  const invalidTargets: InvalidTarget[] = [
    { backup_owner: "octocat" },
    { ...parameters, backup_branch: "../bad" },
    { endpoint: "https://foreign.example" },
  ];
  it.each(invalidTargets)(
    "refuses invalid target parameters before HTTP: %o",
    async (parameters) => {
      const fixture = current();
      const count = fixture.state.requests.length;
      await expect(
        configureNativeGithubPersonal(
          { ...fixture.draft, parameters },
          fixture.transport,
        ),
      ).rejects.toThrow();
      expect(fixture.state.requests).toHaveLength(count);
    },
  );
  it("does not save a nonexistent branch or discard the existing configured binding", async () => {
    const fixture = current();
    const previous = readNativeConnector(fixture.saved.connectionId);
    await expect(
      setTarget({ ...parameters, backup_branch: "missing" }),
    ).rejects.toThrow();
    expect(readNativeConnector(fixture.saved.connectionId)).toEqual(previous);
  });
});
