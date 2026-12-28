import {
  VAULT_EXPORT_FORMAT,
  createItem,
  readVaultFile,
} from "@opensesame/vault-core";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { vaultStore } from "../vault/store.js";
import {
  backUpVaultToSecretBackend,
  restoreVaultFromSecretBackend,
} from "./backup-transfer.js";
import { backupFixture } from "./backup-transfer.test-support.js";
import { deferred, runtimePassword } from "./runtime.test-support.js";

let fixture: Awaited<ReturnType<typeof backupFixture>>;
beforeEach(async () => {
  fixture = await backupFixture();
});
afterEach(async () => {
  vi.restoreAllMocks();
  await fixture.close();
});
async function sourceSecret() {
  const item = createItem("secret", "Original item");
  item.value = "original-plaintext-secret-fixture";
  await vaultStore.saveItem(item);
  return item;
}
async function purge(id: string) {
  await vaultStore.trashItem(id);
  await vaultStore.purgeItem(id);
}

it("transfers actual ciphertext over HTTP, verifies read-back, and restores through the real sealed merge without uploading the unlock password", async () => {
  const source = await sourceSecret();
  const backup = await backUpVaultToSecretBackend(
    fixture.open,
    "Ciphertext vault backup",
  );
  const posts = fixture.server.requests.filter(
    (request) => request.method === "POST",
  );
  expect(posts).toHaveLength(1);
  expect(posts[0]?.body).toContain("opensesame-offline-backup");
  expect(posts[0]?.body).not.toContain(source.value);
  expect(posts[0]?.body).not.toContain(runtimePassword);
  const saved = await fixture.open.backend.getItem(
    backup.id,
    fixture.open.session,
  );
  expect(readVaultFile(saved.notes).body.ctB64).toBeTruthy();
  await purge(source.id);
  const kept = createItem("note", "Keep this later note");
  kept.notes = "Newer note";
  await vaultStore.saveItem(kept);
  await expect(
    restoreVaultFromSecretBackend(fixture.open, backup.id, "wrong-password"),
  ).rejects.toThrow();
  expect(
    vaultStore.getSnapshot().items.some((item) => item.id === source.id),
  ).toBe(false);
  expect(
    await restoreVaultFromSecretBackend(fixture.open, backup.id, null),
  ).toBe(1);
  expect(vaultStore.getSnapshot().items).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: source.id, value: source.value }),
      expect.objectContaining({ id: kept.id }),
    ]),
  );
  expect(
    await restoreVaultFromSecretBackend(fixture.open, backup.id, null),
  ).toBe(0);
});
it("requires the source passkey for a passkey backup even with an enrolled PIN", async () => {
  await vaultStore.enrollPin("73918426");
  const source = await sourceSecret();
  const backup = await backUpVaultToSecretBackend(
    fixture.open,
    "Passkey backup",
  );
  await purge(source.id);
  await expect(
    restoreVaultFromSecretBackend(fixture.open, backup.id, "73918426"),
  ).rejects.toThrow(/passkey/);
  const get = fixture.get.mockRejectedValueOnce(
    new DOMException("Cancelled", "NotAllowedError"),
  );
  await expect(
    restoreVaultFromSecretBackend(fixture.open, backup.id, null),
  ).rejects.toThrow("Cancelled");
  await expect(
    restoreVaultFromSecretBackend(fixture.open, backup.id, null),
  ).resolves.toBe(1);
  expect(get).toHaveBeenCalledTimes(2);
  expect(
    fixture.server.requests.every((req) => !req.body.includes("73918426")),
  ).toBe(true);
});
it("offers all backup passkeys and opens with the credential that answered", async () => {
  const source = await sourceSecret();
  const backup = await backUpVaultToSecretBackend(
    fixture.open,
    "Synced backup",
  );
  const stored = fixture.records.get(backup.id);
  const field = stored?.fields.find((row) => row.id === "notesPlain");
  if (!field) throw new Error("Expected backup notes");
  const file = readVaultFile(field.value);
  const original = file.header.unlocks?.passkey;
  if (!original) throw new Error("Expected passkey");
  const missing = { ...original, credentialIdB64: "dW5hdmFpbGFibGU=" };
  file.header.unlocks = { passkey: missing, passkeys: [missing, original] };
  field.value = JSON.stringify({ ...file, format: VAULT_EXPORT_FORMAT });
  await purge(source.id);
  await expect(
    restoreVaultFromSecretBackend(fixture.open, backup.id, null),
  ).resolves.toBe(1);
  expect(fixture.get.mock.calls[0]?.[0]).toEqual([missing, original]);
});
it("refuses truncated destination values and preflights declared size limits before a write", async () => {
  await sourceSecret();
  fixture.truncate();
  await expect(
    backUpVaultToSecretBackend(fixture.open, "Truncated backup"),
  ).rejects.toMatchObject({ code: "response" });
  const descriptor = fixture.open.backend.capabilities.vaultBackup;
  if (!descriptor) throw new Error("Expected a writable backup field");
  descriptor.maxBytes = 1;
  const before = fixture.server.requests.length;
  await expect(
    backUpVaultToSecretBackend(fixture.open, "Too large"),
  ).rejects.toMatchObject({ code: "unsupported" });
  expect(fixture.server.requests).toHaveLength(before);
});
it("generic notes are not backups, and guest or locked vaults cannot upload or restore", async () => {
  const item = await fixture.open.backend.createItem?.(
    {
      name: "Ordinary note",
      kind: "note",
      notes: "ordinary plaintext note",
      secret: "",
    },
    fixture.open.session,
  );
  if (!item) throw new Error("Expected remote note");
  await expect(
    restoreVaultFromSecretBackend(fixture.open, item.id, runtimePassword),
  ).rejects.toMatchObject({ code: "response" });
  vaultStore.lock();
  await expect(
    backUpVaultToSecretBackend(fixture.open, "Locked"),
  ).rejects.toMatchObject({ code: "locked" });
  await vaultStore.createGuest();
  const before = fixture.server.requests.length;
  await expect(
    backUpVaultToSecretBackend(fixture.open, "Guest"),
  ).rejects.toMatchObject({ code: "locked" });
  await expect(
    restoreVaultFromSecretBackend(fixture.open, item.id, runtimePassword),
  ).rejects.toMatchObject({ code: "locked" });
  expect(fixture.server.requests).toHaveLength(before);
});
it("a source lock during upload prevents a successful verification result", async () => {
  await sourceSecret();
  const paused = fixture.pause();
  const pending = backUpVaultToSecretBackend(fixture.open, "Paused upload");
  const failure = expect(pending).rejects.toMatchObject({ code: "stale" });
  await paused.entered;
  vaultStore.lock();
  paused.resume();
  await failure;
});
it("a lock and different vault activation during restore key derivation cannot receive the old vault's decrypted items", async () => {
  await sourceSecret();
  const backup = await backUpVaultToSecretBackend(fixture.open, "Restore race");
  const entered = deferred<void>();
  const resume = deferred<void>();
  const get = fixture.get.getMockImplementation();
  if (!get) throw new Error("Expected a test authenticator");
  fixture.get.mockImplementationOnce(async (records) => {
    entered.resolve();
    await resume.promise;
    return get(records);
  });
  const pending = restoreVaultFromSecretBackend(fixture.open, backup.id, null);
  const failure = expect(pending).rejects.toThrow();
  await entered.promise;
  vaultStore.lock();
  await vaultStore.createGuest();
  resume.resolve();
  await failure;
  expect(vaultStore.getSnapshot()).toMatchObject({
    status: "unlocked",
    guest: true,
    items: [],
  });
});
