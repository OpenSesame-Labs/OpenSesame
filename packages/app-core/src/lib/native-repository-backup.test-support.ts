import { createDecipheriv } from "node:crypto";
import { createItem, readVaultFile } from "@opensesame/vault-core";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { readDeviceRows } from "./device-connector-records.js";
import { ensureDeviceIdentityKey } from "./device-identity-key.js";
import { kvFlush } from "./kv.js";
import type { nativeBitbucketBackupFixture } from "./native-bitbucket-backup.test-support.js";
import type { nativeCodebergBackupFixture } from "./native-codeberg-backup.test-support.js";
import { readNativeConnector } from "./native-connector-store.js";
import type { NativeProviderTransport } from "./native-connector-transport.js";
import type { nativeGithubBackupFixture } from "./native-github-backup.test-support.js";
import type { nativeGitlabBackupFixture } from "./native-gitlab-backup.test-support.js";
import { createProject, setActiveProject } from "./projects.js";
import {
  type SecretBackendBackupHandle,
  backUpVaultToSecretBackend,
  restoreVaultFromSecretBackend,
} from "./secret-backends/backup-transfer.js";
import type { SecretBackendItem } from "./secret-backends/types.js";
import { sealTestVault, testVaultKey } from "./vault/passkey.test-support.js";
import { VaultStore, vaultStore } from "./vault/store.js";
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

async function verifyRestore(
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

type Fixture = Awaited<
  ReturnType<
    | typeof nativeGithubBackupFixture
    | typeof nativeCodebergBackupFixture
    | typeof nativeGitlabBackupFixture
    | typeof nativeBitbucketBackupFixture
  >
>;
type Repository<F extends Fixture, T extends { branch: string }> = {
  name: string;
  fixture: () => Promise<F>;
  connect: (
    id: string,
    target: T,
    options: {
      vault: VaultStore;
      transport: NativeProviderTransport;
      signal?: AbortSignal;
    },
  ) => Promise<SecretBackendBackupHandle>;
  target: T;
  token: string;
  corruptions: string[];
  statuses: number[];
  edit: (fixture: F) => Promise<void>;
};

type Prepared = {
  handle: SecretBackendBackupHandle;
  backup: { id: string };
  stored: SecretBackendItem;
};
export function repositoryBackup<
  F extends Fixture,
  T extends { branch: string },
>(spec: Repository<F, T>) {
  let fixture: F;
  const handles: SecretBackendBackupHandle[] = [];
  const tasks: Promise<unknown>[] = [];
  beforeEach(async () => {
    fixture = await spec.fixture();
  });
  afterEach(async () => {
    for (const open of handles.splice(0))
      await open.backend.disconnect(open.session);
    await Promise.allSettled(tasks.splice(0));
    vi.restoreAllMocks();
    await setActiveProject("personal");
    await fixture.close();
  });
  async function open() {
    const handle = await spec.connect(fixture.saved.connectionId, spec.target, {
      vault: vaultStore,
      transport: fixture.transport,
      signal: fixture.action.signal,
    });
    handles.push(handle);
    return handle;
  }
  async function prepared() {
    const entry = createItem("secret", `${spec.name} source only`);
    entry.value = `${spec.name.toLowerCase()}-native-encrypted-vault-canary`;
    await vaultStore.saveItem(entry);
    const handle = await open();
    const backup = await backUpVaultToSecretBackend(
      handle,
      `Native ${spec.name} backup`,
    );
    const stored = await handle.backend.getItem(backup.id, handle.session);
    return { entry, handle, backup, stored };
  }

  async function restore() {
    await vaultStore.enrollPin("83619472");
    const { entry, handle, backup, stored } = await prepared();
    const blob = fixture.state.files.get(backup.id);
    expect(blob).toBeDefined();
    expect(blob?.bytes.toString()).not.toContain(entry.value);
    expect(blob?.bytes.toString()).not.toContain(spec.token);
    expect(JSON.stringify(readDeviceRows())).not.toContain(spec.token);
    await kvFlush();
    expect([...fixture.local.files.values()].join()).not.toContain(spec.token);
    await verifyRestore(handle, backup.id, stored.notes, entry);
    return backup.id;
  }
  const current = () => fixture;
  const invalidTarget = () =>
    spec.connect(
      fixture.saved.connectionId,
      { ...spec.target, branch: "../main" },
      { vault: vaultStore, transport: fixture.transport },
    );
  const runtime = {
    current,
    open,
    prepared,
    restore,
    conflict: (field: "sha" | "last_commit_id" | "commit") =>
      exerciseConflict(fixture, prepared, field),
    invalidTarget,
    tasks,
    edit: () => spec.edit(fixture),
  };
  testFailures(runtime, spec.corruptions, spec.statuses, spec.token);
  testValidation(runtime);
  return runtime;
}
type Runtime = {
  current: () => Fixture;
  open: () => Promise<SecretBackendBackupHandle>;
  prepared: () => Promise<{
    handle: SecretBackendBackupHandle;
    backup: { id: string };
  }>;
  invalidTarget: () => Promise<SecretBackendBackupHandle>;
  tasks: Promise<unknown>[];
  edit: () => Promise<void>;
};
function testFailures(
  { current, open, prepared, tasks, edit }: Runtime,
  corruptions: string[],
  statuses: number[],
  token: string,
) {
  it.each(corruptions)(
    "rejects actual malformed %s provider data",
    async (corrupt) => {
      const fixture = current();
      const { handle, backup } = await prepared();
      fixture.state.corrupt = corrupt;
      await expect(
        handle.backend.getItem(backup.id, handle.session),
      ).rejects.toThrow();
    },
  );
  it.each(statuses)(
    "sanitizes actual HTTP %s and invalidates only refused credentials",
    async (status) => {
      const fixture = current();
      const handle = await open();
      fixture.state.deny = status;
      let message = "";
      try {
        await handle.backend.getItem(
          "opensesame-vault.backup.json",
          handle.session,
        );
      } catch (error) {
        message = String(error);
      }
      expect(message).not.toContain(token);
      expect(message).not.toBe("");
      expect(
        readNativeConnector(fixture.saved.connectionId)?.status === "connected",
      ).toBe(status !== 401);
    },
  );
  it.each(["provider", "action", "vault", "edit", "disconnect"] as const)(
    "drains actual held I/O when %s authority ends",
    async (withdrawal) => {
      const fixture = current();
      const handle = await open();
      fixture.state.hold = "GET";
      const pending = handle.backend.getItem(
        "opensesame-vault.backup.json",
        handle.session,
      );
      tasks.push(pending);
      const rejected = expect(pending).rejects.toThrow();
      await expect.poll(() => fixture.state.held).toBeDefined();
      if (withdrawal === "provider") fixture.provider.abort();
      if (withdrawal === "action") fixture.action.abort();
      if (withdrawal === "vault") vaultStore.lock();
      if (withdrawal === "disconnect")
        await handle.backend.disconnect(handle.session);
      if (withdrawal === "edit") await edit();
      await rejected;
      await expect.poll(() => fixture.state.held?.premature).toBe(true);
      const count = fixture.state.requests.length;
      await expect(
        handle.backend.getItem("opensesame-vault.backup.json", handle.session),
      ).rejects.toThrow();
      expect(fixture.state.requests).toHaveLength(count);
    },
  );
}
function createInput(notes: string) {
  return { name: "Encrypted vault", kind: "note" as const, notes, secret: "" };
}
function testValidation({ current, open, invalidTarget }: Runtime) {
  it("validates target, session, ciphertext, size and expected SHA before protected writes", async () => {
    const fixture = current();
    await expect(invalidTarget()).rejects.toMatchObject({
      code: "configuration",
    });
    const handle = await open();
    const count = fixture.state.requests.length;
    await expect(
      handle.backend.getItem("../foreign", handle.session),
    ).rejects.toMatchObject({ code: "configuration" });
    await expect(
      handle.backend.getItem("opensesame-vault.backup.json", {
        ...handle.session,
      }),
    ).rejects.toMatchObject({ code: "stale" });
    const create = handle.backend.createItem;
    const update = handle.backend.updateItem;
    if (!create || !update) throw new Error("Missing native backup methods");
    await expect(
      create(createInput("plaintext"), handle.session),
    ).rejects.toMatchObject({ code: "response" });
    await expect(
      create(createInput("é".repeat(262145)), handle.session),
    ).rejects.toMatchObject({ code: "unsupported" });
    await expect(
      update("opensesame-vault.backup.json", createInput("{}"), handle.session),
    ).rejects.toMatchObject({ code: "configuration" });
    expect(fixture.state.requests).toHaveLength(count);
  });
}

async function exerciseConflict(
  fixture: Fixture,
  prepared: () => Promise<Prepared>,
  field: "sha" | "last_commit_id" | "commit",
) {
  const { handle, backup, stored } = await prepared();
  const { updateItem: update } = handle.backend;
  if (!update) throw new Error("Missing native CAS update");
  // Bitbucket checks the branch parent even for an unchanged payload.
  let notes = stored.notes;
  if (field !== "commit") {
    await vaultStore.saveItem(createItem("note", "Later edit"));
    const later = await backUpVaultToSecretBackend(handle, "Later backup");
    notes = (await handle.backend.getItem(later.id, handle.session)).notes;
  }
  const input = (revision?: string) => ({
    ...createInput(notes),
    fields: { [field]: revision ?? "" },
  });
  const original = input(stored.fields?.[field]);
  const updated = await update(backup.id, original, handle.session);
  const revision = updated.fields?.[field];
  expect(revision).not.toBe(stored.fields?.[field]);
  await expect(
    update(backup.id, original, handle.session),
  ).rejects.toMatchObject({ code: "configuration" });
  fixture.state.race = true;
  await expect(
    update(backup.id, input(revision), handle.session),
  ).rejects.toMatchObject({ code: "configuration" });
  if (field === "commit") {
    expect(
      "received" in fixture.state &&
        fixture.state.received.some((row) => row.status === 409),
    ).toBe(true);
  } else {
    const blob = fixture.state.files.get(backup.id);
    const head = blob && ("sha" in blob ? blob.sha : blob.lastCommit);
    expect(head).not.toBe(revision);
  }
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

  return stored.fields?.[field];
}
