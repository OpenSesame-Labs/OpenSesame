import { createItem } from "@opensesame/vault-core";
import { expect, it } from "vitest";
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
import { repositoryBackup } from "./native-repository-backup.test-support.js";
import { backUpVaultToSecretBackend } from "./secret-backends/backup-transfer.js";
import { vaultStore } from "./vault/store.js";

const { current, open, restore, conflict } = repositoryBackup({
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
it("uses actual Contents/ref TLS requests and independently decrypts ciphertext, then restores into a separate passkey vault", async () => {
  const fixture = current();
  const id = await restore();
  const blob = fixture.state.files.get(id);
  expect(blob?.sha).toBe(gitBlob(blob?.bytes ?? Buffer.alloc(0)));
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
  const previous = await conflict("sha");
  const puts = fixture.state.requests.filter((row) => row.method === "PUT");
  expect(JSON.parse(puts[2]?.body ?? "{}").sha).toBe(previous);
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
