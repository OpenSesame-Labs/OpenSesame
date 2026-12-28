import { createItem } from "@opensesame/vault-core";
import { expect, it, vi } from "vitest";
import { readDeviceRows } from "./device-connector-records.js";
import { kvFlush } from "./kv.js";
import { configureNativeBrowserOAuthConnector } from "./native-browser-oauth-connectors.js";
import { openNativeCodebergBackup } from "./native-codeberg-backup.js";
import {
  codebergBackupTarget,
  codebergBackupToken,
  gitBlob,
  nativeCodebergBackupFixture,
} from "./native-codeberg-backup.test-support.js";
import { readNativeConnector } from "./native-connector-store.js";
import {
  repositoryBackup,
  verifyRestore,
} from "./native-repository-backup.test-support.js";
import { backUpVaultToSecretBackend } from "./secret-backends/backup-transfer.js";
import { vaultStore } from "./vault/store.js";

const { current, open, prepared } = repositoryBackup({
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
  expect(blob?.bytes.toString()).not.toContain(codebergBackupToken);
  expect(JSON.stringify(readDeviceRows())).not.toContain(codebergBackupToken);
  await kvFlush();
  expect([...fixture.local.files.values()].join()).not.toContain(
    codebergBackupToken,
  );
  await verifyRestore(handle, backup.id, stored.notes, entry);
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
  expect(JSON.parse(puts[0]?.body ?? "{}").sha).toBe(stored.fields?.sha);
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
