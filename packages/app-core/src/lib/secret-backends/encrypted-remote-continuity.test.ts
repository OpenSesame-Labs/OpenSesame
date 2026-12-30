import { type CredentialItem, createCredential } from "@opensesame/vault-core";
import { afterEach, expect, it, vi } from "vitest";
import { readDeviceRows } from "../device-connector-records.js";
import { kvForgetAll, kvSeams } from "../kv.js";
import { backupKey } from "../vault/passkey.test-support.js";
import { vaultStore } from "../vault/store.js";
import { vaultCredentialField } from "../vault-credential-custody.js";
import { BODY_PATH, tombFileKey } from "../vfs.js";
import { readSecretBackendCredentialItems } from "./credential-custody.js";
import { createEncryptedRemoteBackend } from "./encrypted-remote.js";
import {
  encryptedRemoteFixture,
  freshLocalVault,
  independentSeal,
  initialStore,
} from "./encrypted-remote.test-support.js";
import {
  ENCRYPTED_REMOTE_CONTINUITY_FIELD,
  createEncryptedRemoteContinuity,
  encryptedRemoteContinuitySeed,
  readEncryptedRemoteContinuity,
} from "./encrypted-remote-continuity.js";
import { saveSecretBackendConnection } from "./runtime.js";
import { remoteDraft } from "./runtime.test-support.js";
import {
  hydrateSecretBackendConnections,
  readSecretBackendConnection,
} from "./store.js";
import type { SecretBackendTransport } from "./transport.js";

const closes: (() => Promise<void>)[] = [];
const pending: Promise<unknown>[] = [];
afterEach(async () => {
  for (const close of closes.splice(0).reverse()) await close();
  await Promise.allSettled(pending.splice(0));
});
async function remote() {
  const f = await encryptedRemoteFixture();
  closes.push(f.close);
  return f;
}

function encryptedBackend(
  readKey: () => CredentialItem,
  transport: SecretBackendTransport,
) {
  return createEncryptedRemoteBackend(
    transport,
    createEncryptedRemoteContinuity(readKey, transport),
  );
}

async function restoreBackup(files: Map<string, string>, pin: string) {
  await vaultStore.flushPendingWrites();
  const exported = vaultStore.exportSealed();

  await freshLocalVault(files, pin);
  await vaultStore.importSealed(exported, await backupKey(exported), {
    adoptIdentity: false,
  });
  vaultStore.lock();
  kvForgetAll();
  await vaultStore.unlockWithPin(pin);
}

async function setup() {
  const f = await remote();
  const id = crypto.randomUUID();
  const key = createCredential(
    { id, type: "token", token: f.config.encryptionKey, expiresAt: "" },
    "Inventory encryption key",
  );
  key.fields.push(encryptedRemoteContinuitySeed(f.config));
  await vaultStore.saveItem(key);
  const readKey = (): CredentialItem => {
    const item = vaultStore.getSnapshot().items.find((row) => row.id === id);
    if (!item || item.kind !== "credential")
      throw new Error("The original inventory key left its vault.");
    return item;
  };
  const backend = (transport: SecretBackendTransport) =>
    encryptedBackend(readKey, transport);
  return { ...f, readKey, backend, original: backend(f.transport) };
}
it("seals revision/digest into the actual key Token and rejects genuine old ciphertext after a fresh vault/session activation", async () => {
  const f = await setup();
  const old = f.state.bytes;
  const session = await f.original.authenticate(f.config);
  expect(readEncryptedRemoteContinuity(f.readKey(), f.config).revision).toBe(1);
  await f.original.createItem?.(
    { name: "Newer authenticated note", notes: "kept", secret: "" },
    session,
  );
  expect(readEncryptedRemoteContinuity(f.readKey(), f.config).revision).toBe(2);
  await f.original.disconnect(session);
  vaultStore.lock();
  kvForgetAll();
  await vaultStore.unlockWithPasskey();
  f.state.bytes = old;
  const cold = f.backend(f.capture().transport);
  await expect(cold.authenticate(f.config)).rejects.toMatchObject({
    code: "stale",
  });
  f.state.bytes = independentSeal(initialStore(2), f.config.objectUrl);
  await expect(cold.authenticate(f.config)).rejects.toMatchObject({
    code: "stale",
  });
  expect(readEncryptedRemoteContinuity(f.readKey(), f.config).revision).toBe(2);
});
it.each(["missing", "duplicate", "malformed"])(
  "refuses %s durable checkpoint metadata without a provider write",
  async (mode) => {
    const f = await setup();
    const item = structuredClone(f.readKey());
    const field = item.fields.find(
      (row) => row.id === ENCRYPTED_REMOTE_CONTINUITY_FIELD,
    );
    if (!field) throw new Error("Missing seeded continuity field");
    if (mode === "missing")
      item.fields = item.fields.filter((row) => row !== field);
    if (mode === "duplicate") item.fields.push({ ...field });
    if (mode === "malformed") field.value = "malformed";
    await vaultStore.saveItem(item);
    await expect(f.original.authenticate(f.config)).rejects.toThrow();
    expect(f.requests.every((row) => row.method === "GET")).toBe(true);
  },
);
it("fails authentication if its monotonic point cannot be durably committed, preserving the previous point", async () => {
  const f = await setup();
  const original = kvSeams.kvSetDurable;
  const body = tombFileKey(vaultStore.getSnapshot().tomb, BODY_PATH);
  const fail = vi
    .spyOn(kvSeams, "kvSetDurable")
    .mockImplementation((key, value, check) =>
      key === body
        ? Promise.reject(new Error("Owned storage failure"))
        : original(key, value, check),
    );
  try {
    await expect(f.original.authenticate(f.config)).rejects.toThrow(
      "Owned storage failure",
    );
  } finally {
    fail.mockRestore();
  }
  expect(readEncryptedRemoteContinuity(f.readKey(), f.config).revision).toBe(0);
  expect(f.requests.every((row) => row.method === "GET")).toBe(true);
});
it("carries the authenticated point through a real sealed backup into a fresh PIN vault", async () => {
  const f = await setup();
  const session = await f.original.authenticate(f.config);
  const old = f.state.bytes;
  await f.original.createItem?.(
    { name: "Portable continuity", notes: "point", secret: "" },
    session,
  );
  await f.original.disconnect(session);
  await restoreBackup(f.files, "51938642");
  expect(readEncryptedRemoteContinuity(f.readKey(), f.config).revision).toBe(2);
  f.state.bytes = old;
  await expect(
    f.backend(f.capture().transport).authenticate(f.config),
  ).rejects.toMatchObject({ code: "stale" });
});
it("withdrawal while a real read is held cannot advance the stored point or send a late write", async () => {
  const f = await setup();
  const session = await f.original.authenticate(f.config);
  f.state.bytes = independentSeal(initialStore(2), f.config.objectUrl);
  f.state.hold = true;
  const rejected = expect(f.original.listItems(session)).rejects.toThrow();
  pending.push(rejected);
  await f.entered.promise;
  vaultStore.lock();
  f.release.resolve();
  await rejected;
  await vaultStore.unlockWithPasskey();
  expect(readEncryptedRemoteContinuity(f.readKey(), f.config).revision).toBe(1);
  expect(f.requests.every((row) => row.method === "GET")).toBe(true);
});

async function savedConnection() {
  const f = await remote();
  const draft = {
    ...remoteDraft(),
    baseUrl: f.config.objectUrl,
    encryptionKey: f.config.encryptionKey,
    remoteStoreId: f.config.storeId,
    token: f.config.bearerToken,
  };
  const saved = await saveSecretBackendConnection(draft);
  const readKey = (): CredentialItem => {
    const publicDraft = readSecretBackendConnection(saved.connectionId);
    const row = readDeviceRows().find(
      (item) => item.connectionId === saved.connectionId,
    );
    if (!publicDraft || !row) throw new Error("Saved connection is missing.");
    const items = readSecretBackendCredentialItems(
      publicDraft,
      vaultStore.getSnapshot().tomb,
      row.fields.secret_backend_credentials ?? "",
    );
    const item = items.find(
      (item) => vaultCredentialField(item) === "encryptionKey",
    );
    if (!item) throw new Error("Saved key reference is missing.");
    return item;
  };
  const backend = () => encryptedBackend(readKey, f.capture().transport);
  const original = backend();
  return { ...f, draft, saved, readKey, backend, original };
}
it("preserves the authenticated floor on rename, fences the previous key reference and cold-reloads the new reference", async () => {
  const f = await savedConnection();
  expect(readEncryptedRemoteContinuity(f.readKey(), f.config).revision).toBe(0);
  const session = await f.original.authenticate(f.config);
  await f.original.createItem?.(
    { name: "Newer note", notes: "revision two", secret: "" },
    session,
  );
  const oldId = f.readKey().id;
  await saveSecretBackendConnection(
    { ...f.draft, name: "Renamed", token: "", encryptionKey: "" },
    f.saved.connectionId,
  );
  expect(f.readKey().id).not.toBe(oldId);
  expect(readEncryptedRemoteContinuity(f.readKey(), f.config).revision).toBe(2);
  const puts = f.requests.filter((row) => row.method === "PUT").length;
  await expect(
    f.original.createItem?.(
      { name: "Withdrawn old key", notes: "", secret: "" },
      session,
    ),
  ).rejects.toThrow();
  expect(f.requests.filter((row) => row.method === "PUT")).toHaveLength(puts);
  vaultStore.lock();
  kvForgetAll();
  await vaultStore.unlockWithPasskey();
  await hydrateSecretBackendConnections();
  const cold = f.backend();
  const current = await cold.authenticate(f.config);
  await cold.createItem?.(
    { name: "Cold session note", notes: "revision three", secret: "" },
    current,
  );
  expect(readEncryptedRemoteContinuity(f.readKey(), f.config).revision).toBe(3);
});
it("retains continuity across explicit same-target key replacement and refuses wrong-key authentication without overwriting", async () => {
  const f = await savedConnection();
  const session = await f.original.authenticate(f.config);
  await f.original.createItem?.(
    { name: "Counter floor", notes: "", secret: "" },
    session,
  );
  const encryptionKey = Buffer.alloc(32, 33).toString("base64");
  await saveSecretBackendConnection(
    { ...f.draft, encryptionKey },
    f.saved.connectionId,
  );
  expect(readEncryptedRemoteContinuity(f.readKey(), f.config).revision).toBe(2);
  const puts = f.requests.filter((row) => row.method === "PUT").length;
  await expect(
    f.backend().authenticate({ ...f.config, encryptionKey }),
  ).rejects.toThrow();
  expect(f.requests.filter((row) => row.method === "PUT")).toHaveLength(puts);
});
it("uses an explicit new store identity without carrying an unrelated store floor", async () => {
  const f = await savedConnection();
  await f.original.authenticate(f.config);
  const remoteStoreId = crypto.randomUUID();
  await saveSecretBackendConnection(
    { ...f.draft, remoteStoreId },
    f.saved.connectionId,
  );
  expect(
    readEncryptedRemoteContinuity(f.readKey(), {
      objectUrl: f.config.objectUrl,
      storeId: remoteStoreId,
    }).revision,
  ).toBe(0);
  expect(f.requests.every((row) => row.method === "GET")).toBe(true);
});
it("recovers a restored portable key floor before publishing a new device connection and rejects old ciphertext", async () => {
  const f = await savedConnection();
  const old = f.state.bytes;
  const session = await f.original.authenticate(f.config);
  await f.original.createItem?.(
    { name: "Portable floor", notes: "", secret: "" },
    session,
  );
  await restoreBackup(f.files, "51793624");
  await hydrateSecretBackendConnections();
  const replacement = await saveSecretBackendConnection(f.draft);
  const publicDraft = readSecretBackendConnection(replacement.connectionId);
  const row = readDeviceRows().find(
    (item) => item.connectionId === replacement.connectionId,
  );
  if (!publicDraft || !row)
    throw new Error("Restored configuration is missing.");
  const readKey = () => {
    const key = readSecretBackendCredentialItems(
      publicDraft,
      vaultStore.getSnapshot().tomb,
      row.fields.secret_backend_credentials ?? "",
    ).find((item) => vaultCredentialField(item) === "encryptionKey");
    if (!key) throw new Error("Missing restored key.");
    return key;
  };
  expect(readEncryptedRemoteContinuity(readKey(), f.config).revision).toBe(2);
  f.state.bytes = old;
  const transport = f.capture().transport;
  await expect(
    encryptedBackend(readKey, transport).authenticate(f.config),
  ).rejects.toMatchObject({ code: "stale" });
});
