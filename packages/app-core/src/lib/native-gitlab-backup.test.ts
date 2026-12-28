import { expect, it } from "vitest";
import { configureNativeApiConnector } from "./native-api-connectors.js";
import { readNativeConnector } from "./native-connector-store.js";
import { openNativeGitlabBackup } from "./native-gitlab-backup.js";
import {
  gitlabBackupTarget,
  gitlabBackupToken,
  nativeGitlabBackupFixture,
} from "./native-gitlab-backup.test-support.js";
import { repositoryBackup } from "./native-repository-backup.test-support.js";
import { backUpVaultToSecretBackend } from "./secret-backends/backup-transfer.js";

const { current, open, restore, conflict } = repositoryBackup({
  name: "Gitlab",
  fixture: nativeGitlabBackupFixture,
  connect: openNativeGitlabBackup,
  target: gitlabBackupTarget,
  token: gitlabBackupToken,
  corruptions: [
    "digest",
    "path",
    "encoding",
    "size",
    "ciphertext",
    "large",
    "ref",
    "commit",
    "last",
  ],
  statuses: [400, 401, 403, 404, 409, 422, 429, 500],
  async edit(fixture) {
    fixture.state.hold = "";
    await configureNativeApiConnector(
      {
        ...fixture.draft,
        connectionId: fixture.saved.connectionId,
        revision: readNativeConnector(fixture.saved.connectionId)?.revision,
        displayName: "Changed backup token connection",
      },
      fixture.transport,
    );
  },
});
it("uses actual Contents/ref TLS requests and independently decrypts ciphertext, then restores into a separate passkey vault", async () => {
  const fixture = current();
  const id = await restore();
  const blob = fixture.state.files.get(id);
  expect(blob?.lastCommit).toMatch(/^[a-f0-9]{40}$/);
  const paths = fixture.state.requests.map((row) => row.url);
  expect(
    paths.some((path) => path.includes("/branches/backup%2Fencrypted")),
  ).toBe(true);
  expect(
    paths
      .filter(
        (path) => path.includes("/repository/files/") && path.includes("?ref="),
      )
      .every((path) => /\?ref=[a-f0-9]{40}$/.test(path)),
  ).toBe(true);
  const creates = fixture.state.requests.filter(
    (row) => row.method === "POST" && row.url.includes("/repository/files/"),
  );
  expect(creates).toHaveLength(1);
  expect(JSON.parse(creates[0]?.body ?? "{}")).not.toHaveProperty(
    "last_commit_id",
  );
  expect(
    paths.filter((path) => path === "/api/v4/user").length,
  ).toBeGreaterThan(0);
});

it("performs explicit last-commit CAS updates and refuses stale revisions, race conflicts and create collisions", async () => {
  const fixture = current();
  const previous = await conflict("last_commit_id");
  const puts = fixture.state.requests.filter((row) => row.method === "PUT");
  expect(JSON.parse(puts[0]?.body ?? "{}").last_commit_id).toBe(previous);
});

it("rejects a mismatched bare file_path/branch write reply", async () => {
  const fixture = current();
  const handle = await open();
  fixture.state.corrupt = "write";
  await expect(
    backUpVaultToSecretBackend(handle, "Bad write receipt"),
  ).rejects.toMatchObject({ code: "response" });
  expect(fixture.state.files.size).toBe(1);
});
it("does not report success if a concurrent branch update replaced the written ciphertext before immutable readback", async () => {
  const fixture = current();
  const handle = await open();
  fixture.state.afterWriteRace = true;
  await expect(
    backUpVaultToSecretBackend(handle, "Racing receipt"),
  ).rejects.toThrow();
  expect(fixture.state.requests.at(-1)?.url).toMatch(/\?ref=[a-f0-9]{40}$/);
});
