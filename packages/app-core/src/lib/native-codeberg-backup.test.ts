import { createItem } from "@opensesame/vault-core";
import { expect, it } from "vitest";
import { configureNativeBrowserOAuthConnector } from "./native-browser-oauth-connectors.js";
import { openNativeCodebergBackup } from "./native-codeberg-backup.js";
import {
  codebergBackupTarget,
  codebergBackupToken,
  gitBlob,
  nativeCodebergBackupFixture,
} from "./native-codeberg-backup.test-support.js";
import { readNativeConnector } from "./native-connector-store.js";
import { repositoryBackup } from "./native-repository-backup.test-support.js";
import { backUpVaultToSecretBackend } from "./secret-backends/backup-transfer.js";
import { vaultStore } from "./vault/store.js";

const { current, open, restore, conflict } = repositoryBackup({
  name: "Codeberg",
  fixture: nativeCodebergBackupFixture,
  connect: openNativeCodebergBackup,
  target: codebergBackupTarget,
  token: codebergBackupToken,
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
    await configureNativeBrowserOAuthConnector(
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
  expect(blob?.sha).toBe(gitBlob(blob?.bytes ?? Buffer.alloc(0)));
  const paths = fixture.state.requests.map((row) => row.url);
  expect(
    paths.some((path) => path.includes("/branches/backup%2Fencrypted")),
  ).toBe(true);
  expect(
    paths
      .filter((path) => path.includes("/contents/") && path.includes("?ref="))
      .every((path) => /\?ref=[a-f0-9]{40}$/.test(path)),
  ).toBe(true);
  const creates = fixture.state.requests.filter(
    (row) => row.method === "POST" && row.url.includes("/contents/"),
  );
  expect(creates).toHaveLength(1);
  expect(JSON.parse(creates[0]?.body ?? "{}")).not.toHaveProperty("sha");
  expect(fixture.state.exchanges).toBe(1);
});

it("performs explicit SHA-CAS updates and refuses stale revisions, race conflicts and create collisions", async () => {
  const fixture = current();
  const previous = await conflict("sha");
  const puts = fixture.state.requests.filter((row) => row.method === "PUT");
  expect(JSON.parse(puts[0]?.body ?? "{}").sha).toBe(previous);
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

it("reads back the returned immutable commit instead of accepting the current branch as a write receipt", async () => {
  const fixture = current();
  const handle = await open();
  fixture.state.corrupt = "commit";
  await expect(
    backUpVaultToSecretBackend(handle, "False receipt"),
  ).rejects.toMatchObject({ code: "not-found" });
  expect(fixture.state.files.size).toBe(1);
  expect(fixture.state.requests.at(-1)?.url).toMatch(/\?ref=f{40}$/);
});
