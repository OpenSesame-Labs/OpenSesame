import { describe, expect, it } from "vitest";
import { configureNativeApiConnector } from "./native-api-connectors.js";
import { openNativeBitbucketBackup } from "./native-bitbucket-backup.js";
import * as bitbucket from "./native-bitbucket-backup.test-support.js";
import {
  loadNativeConnectorRecord,
  readNativeConnector,
} from "./native-connector-store.js";
import { openNativeGitlabBackup } from "./native-gitlab-backup.js";
import * as gitlab from "./native-gitlab-backup.test-support.js";
import { repositoryBackup } from "./native-repository-backup.test-support.js";
import { backUpVaultToSecretBackend } from "./secret-backends/backup-transfer.js";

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
