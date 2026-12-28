import { createItem } from "@opensesame/vault-core";
import { expect, it, vi } from "vitest";
import { readDeviceRows } from "./device-connector-records.js";
import { kvFlush } from "./kv.js";
import { configureNativeApiConnector } from "./native-api-connectors.js";
import { readNativeConnector } from "./native-connector-store.js";
import { openNativeGitlabBackup } from "./native-gitlab-backup.js";
import {
  gitlabBackupTarget,
  gitlabBackupToken,
  nativeGitlabBackupFixture,
} from "./native-gitlab-backup.test-support.js";
import {
  repositoryBackup,
  verifyRestore,
} from "./native-repository-backup.test-support.js";
import { backUpVaultToSecretBackend } from "./secret-backends/backup-transfer.js";
import { vaultStore } from "./vault/store.js";

const { current, open, prepared } = repositoryBackup({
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
function createInput(notes: string) {
  return { name: "Encrypted vault", kind: "note" as const, notes, secret: "" };
}
it("uses actual Contents/ref TLS requests and independently decrypts ciphertext, then restores into a separate passkey vault", async () => {
  const fixture = current();
  await vaultStore.enrollPin("83619472");
  const { entry, handle, backup, stored } = await prepared();
  const blob = fixture.state.files.get(backup.id);
  expect(blob).toBeDefined();
  expect(blob?.lastCommit).toMatch(/^[a-f0-9]{40}$/);
  expect(blob?.bytes.toString()).not.toContain(entry.value);
  expect(blob?.bytes.toString()).not.toContain(gitlabBackupToken);
  expect(JSON.stringify(readDeviceRows())).not.toContain(gitlabBackupToken);
  await kvFlush();
  expect([...fixture.local.files.values()].join()).not.toContain(
    gitlabBackupToken,
  );
  await verifyRestore(handle, backup.id, stored.notes, entry);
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
  const { handle, backup, stored } = await prepared();
  const update = handle.backend.updateItem;
  if (!update) throw new Error("Missing native CAS update");
  await vaultStore.saveItem(createItem("note", "Later edit"));
  const later = await backUpVaultToSecretBackend(handle, "Later backup");
  const changed = await handle.backend.getItem(later.id, handle.session);
  const input = {
    ...createInput(changed.notes),
    fields: { last_commit_id: stored.fields?.last_commit_id ?? "" },
  };
  const updated = await update(backup.id, input, handle.session);
  expect(updated.fields?.last_commit_id).not.toBe(
    stored.fields?.last_commit_id,
  );
  await expect(update(backup.id, input, handle.session)).rejects.toMatchObject({
    code: "configuration",
  });
  fixture.state.race = true;
  await expect(
    update(
      backup.id,
      {
        ...input,
        fields: { last_commit_id: updated.fields?.last_commit_id ?? "" },
      },
      handle.session,
    ),
  ).rejects.toMatchObject({ code: "configuration" });
  expect(fixture.state.files.get(backup.id)?.lastCommit).not.toBe(
    updated.fields?.last_commit_id,
  );
  expect((await handle.backend.getItem(backup.id, handle.session)).notes).toBe(
    updated.notes,
  );
  const parts = backup.id.slice("backups/".length, -".json".length).split("-");
  vi.spyOn(crypto, "randomUUID").mockImplementation(
    () => `${parts[0]}-${parts[1]}-${parts[2]}-${parts[3]}-${parts[4]}`,
  );
  await expect(
    backUpVaultToSecretBackend(handle, "Collision"),
  ).rejects.toMatchObject({ code: "configuration" });
  const puts = fixture.state.requests.filter((row) => row.method === "PUT");
  expect(JSON.parse(puts[0]?.body ?? "{}").last_commit_id).toBe(
    stored.fields?.last_commit_id,
  );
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
