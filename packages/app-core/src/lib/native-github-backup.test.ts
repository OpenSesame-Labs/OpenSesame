import { createItem } from "@opensesame/vault-core";
import { expect, it, vi } from "vitest";
import {
  DEVICE_CONNECTOR_KEYS,
  readDeviceRows,
} from "./device-connector-records.js";
import { kvFileName, kvFlush, kvForgetFiles, kvHydrate } from "./kv.js";
import { readNativeConnector } from "./native-connector-store.js";
import { openNativeGithubBackup } from "./native-github-backup.js";
import {
  gitBlob,
  githubBackupTarget,
  githubBackupToken,
  nativeGithubBackupFixture,
} from "./native-github-backup.test-support.js";
import { configureNativeGithubPersonal } from "./native-github-personal.js";
import {
  repositoryBackup,
  verifyRestore,
} from "./native-repository-backup.test-support.js";
import { backUpVaultToSecretBackend } from "./secret-backends/backup-transfer.js";
import { vaultStore } from "./vault/store.js";

const { current, open, prepared } = repositoryBackup({
  name: "GitHub",
  fixture: nativeGithubBackupFixture,
  connect: openNativeGithubBackup,
  target: githubBackupTarget,
  token: githubBackupToken,
  corruptions: [
    "sha",
    "path",
    "encoding",
    "size",
    "ciphertext",
    "large",
    "ref",
  ],
  statuses: [401, 403, 404, 409, 422, 429, 500],
  async edit(fixture) {
    await configureNativeGithubPersonal(
      {
        ...fixture.draft,
        connectionId: fixture.saved.connectionId,
        revision: fixture.saved.revision,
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
  expect(blob?.sha).toBe(gitBlob(blob?.bytes ?? Buffer.alloc(0)));
  expect(blob?.bytes.toString()).not.toContain(entry.value);
  expect(blob?.bytes.toString()).not.toContain(githubBackupToken);
  expect(JSON.stringify(readDeviceRows())).not.toContain(githubBackupToken);
  await kvFlush();
  expect([...fixture.local.files.values()].join()).not.toContain(
    githubBackupToken,
  );
  await verifyRestore(handle, backup.id, stored.notes, entry);
  const paths = fixture.state.requests.map((row) => row.url);
  expect(
    paths.some((path) => path.includes("/git/ref/heads/backup/encrypted")),
  ).toBe(true);
  expect(
    paths
      .filter((path) => path.includes("/contents/") && path.includes("?ref="))
      .every((path) => /\?ref=[a-f0-9]{40}$/.test(path)),
  ).toBe(true);
  const puts = fixture.state.requests.filter((row) => row.method === "PUT");
  expect(puts).toHaveLength(1);
  expect(JSON.parse(puts[0]?.body ?? "{}")).not.toHaveProperty("sha");
});

it("performs explicit SHA-CAS updates and refuses stale revisions, race conflicts and create collisions", async () => {
  const fixture = current();
  const { handle, backup, stored } = await prepared();
  const update = handle.backend.updateItem;
  if (!update) throw new Error("Missing native CAS update");
  await vaultStore.saveItem(createItem("note", "Later edit"));
  const later = await backUpVaultToSecretBackend(handle, "Later backup");
  const changed = await handle.backend.getItem(later.id, handle.session);
  const input = {
    ...createInput(changed.notes),
    fields: { sha: stored.fields?.sha ?? "" },
  };
  const updated = await update(backup.id, input, handle.session);
  expect(updated.fields?.sha).not.toBe(stored.fields?.sha);
  await expect(update(backup.id, input, handle.session)).rejects.toMatchObject({
    code: "configuration",
  });
  fixture.state.race = true;
  await expect(
    update(
      backup.id,
      { ...input, fields: { sha: updated.fields?.sha ?? "" } },
      handle.session,
    ),
  ).rejects.toMatchObject({ code: "configuration" });
  expect(fixture.state.files.get(backup.id)?.sha).not.toBe(updated.fields?.sha);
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
  expect(JSON.parse(puts[2]?.body ?? "{}").sha).toBe(stored.fields?.sha);
});

it("requires a real provider commit receipt before reporting a backup write", async () => {
  const fixture = current();
  const handle = await open();
  await vaultStore.saveItem(createItem("note", "Receipt source"));
  fixture.state.corrupt = "write";
  await expect(
    backUpVaultToSecretBackend(handle, "Missing receipt"),
  ).rejects.toMatchObject({ code: "response" });
  expect(fixture.state.files.size).toBe(1);
  expect(
    fixture.state.requests.filter(
      (row) => row.url.includes("/contents/") && row.method === "GET",
    ),
  ).toHaveLength(0);
});

it("verifies and durably preserves an explicit target while ending its prior backup owner", async () => {
  const fixture = current();
  const prior = await open();
  const parameters = {
    backup_owner: "octocat",
    backup_repo: "sealed-vault",
    backup_branch: "backup/encrypted",
  };
  const updated = await configureNativeGithubPersonal(
    {
      ...fixture.draft,
      connectionId: fixture.saved.connectionId,
      revision: fixture.saved.revision,
      parameters,
    },
    fixture.transport,
  );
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
  expect(JSON.stringify(readDeviceRows())).not.toContain(githubBackupToken);
  expect([...fixture.local.files.values()].join()).not.toContain(
    githubBackupToken,
  );
});
type TargetParameters = Record<string, string>;
type InvalidTargets = TargetParameters[];
const invalidTargets: InvalidTargets = [
  { backup_owner: "octocat" },
  {
    backup_owner: "octocat",
    backup_repo: "sealed-vault",
    backup_branch: "../bad",
  },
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
    configureNativeGithubPersonal(
      {
        ...fixture.draft,
        connectionId: fixture.saved.connectionId,
        revision: fixture.saved.revision,
        parameters: {
          backup_owner: "octocat",
          backup_repo: "sealed-vault",
          backup_branch: "missing",
        },
      },
      fixture.transport,
    ),
  ).rejects.toThrow();
  expect(readNativeConnector(fixture.saved.connectionId)).toEqual(previous);
});
