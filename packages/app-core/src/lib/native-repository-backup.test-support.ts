import { createDecipheriv } from "node:crypto";
import { createItem, readVaultFile } from "@opensesame/vault-core";
import { expect } from "vitest";
import { ensureDeviceIdentityKey } from "./device-identity-key.js";
import { createProject, setActiveProject } from "./projects.js";
import {
  type SecretBackendBackupHandle,
  restoreVaultFromSecretBackend,
} from "./secret-backends/backup-transfer.js";
import { sealTestVault, testVaultKey } from "./vault/passkey.test-support.js";
import { VaultStore } from "./vault/store.js";
import { vfsFlush } from "./vfs.js";

async function destination() {
  const project = await createProject(`Restore ${crypto.randomUUID()}`);
  await setActiveProject(project.id);
  const vault = new VaultStore();
  await sealTestVault(vault);
  await vault.enrollPin("68391527");
  const kept = createItem("note", "Existing destination note");
  await vault.saveItem(kept);
  const identity = await ensureDeviceIdentityKey(vault.getSnapshot().tomb);
  return { vault, kept, identity };
}

export async function verifyRestore(
  handle: SecretBackendBackupHandle,
  id: string,
  notes: string,
  entry: { id: string; value: string },
) {
  const file = readVaultFile(notes);
  const raw = await testVaultKey(file.header);
  try {
    const encrypted = Buffer.from(file.body.ctB64, "base64");
    const decipher = createDecipheriv(
      "aes-256-gcm",
      raw,
      Buffer.from(file.body.ivB64, "base64"),
      { authTagLength: 16 },
    );
    decipher.setAAD(Buffer.from(`vault-seal\0${file.tomb}\0body`));
    decipher.setAuthTag(encrypted.subarray(-16));
    const body = Buffer.concat([
      decipher.update(encrypted.subarray(0, -16)),
      decipher.final(),
    ]).toString();
    expect(body).toContain(entry.value);
    const target = await destination();
    try {
      await expect(
        restoreVaultFromSecretBackend(
          handle,
          id,
          "wrong source PIN",
          target.vault,
        ),
      ).rejects.toThrow();
      expect(target.vault.getSnapshot().items).toEqual([
        expect.objectContaining({ id: target.kept.id }),
      ]);
      await expect(
        restoreVaultFromSecretBackend(handle, id, raw, target.vault),
      ).resolves.toBe(1);
      await expect(
        restoreVaultFromSecretBackend(handle, id, raw, target.vault),
      ).resolves.toBe(0);
      await target.vault.flushPendingWrites();
      await vfsFlush();
      target.vault.lock();
      await expect(target.vault.unlockWithPin("83619472")).rejects.toThrow();
      await target.vault.unlockWithPin("68391527");
      expect(target.vault.getSnapshot().items).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: target.kept.id }),
          expect.objectContaining({ id: entry.id, value: entry.value }),
        ]),
      );
      expect(
        (await ensureDeviceIdentityKey(target.vault.getSnapshot().tomb)).keyId,
      ).toBe(target.identity.keyId);
    } finally {
      target.vault.lock();
      await setActiveProject("personal");
    }
  } finally {
    raw.fill(0);
  }
}
