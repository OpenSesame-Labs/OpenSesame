import { expect, it, vi } from "vitest";
import { readDeviceRows } from "./device-connector-records.js";
import { kvFlush } from "./kv.js";
import { configureNativeApiConnector } from "./native-api-connectors.js";
import { openNativeBitbucketBackup } from "./native-bitbucket-backup.js";
import {
  bitbucketBackupTarget,
  bitbucketBackupToken,
  nativeBitbucketBackupFixture,
} from "./native-bitbucket-backup.test-support.js";
import {
  loadNativeConnectorRecord,
  readNativeConnector,
} from "./native-connector-store.js";
import {
  repositoryBackup,
  verifyRestore,
} from "./native-repository-backup.test-support.js";
import { backUpVaultToSecretBackend } from "./secret-backends/backup-transfer.js";
import { vaultStore } from "./vault/store.js";

const { current, open, prepared } = repositoryBackup({
  name: "Bitbucket",
  fixture: nativeBitbucketBackupFixture,
  connect: openNativeBitbucketBackup,
  target: bitbucketBackupTarget,
  token: bitbucketBackupToken,
  corruptions: ["path", "size", "ciphertext", "large", "ref", "link"],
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
  expect(blob?.bytes.toString()).not.toContain(bitbucketBackupToken);
  expect(JSON.stringify(readDeviceRows())).not.toContain(bitbucketBackupToken);
  await kvFlush();
  expect([...fixture.local.files.values()].join()).not.toContain(
    bitbucketBackupToken,
  );
  await verifyRestore(handle, backup.id, stored.notes, entry);
  const paths = fixture.state.requests.map((row) => row.url);
  expect(
    paths.some((path) => path.includes("/refs/branches/backup%2Fencrypted")),
  ).toBe(true);
  const creates = fixture.state.requests.filter((row) => row.method === "POST");
  expect(creates).toHaveLength(1);
  const url = new URL(creates[0]?.url ?? "", "https://api.bitbucket.org");
  expect(url.searchParams.get("parents")).toMatch(/^[a-f0-9]{40}$/);
  expect(url.searchParams.get("branch")).toBe(bitbucketBackupTarget.branch);
  expect(
    [...new URLSearchParams(creates[0]?.body)].map(([name]) => name),
  ).toEqual([`/${backup.id}`]);
  expect(paths.some((path) => path === "/2.0/user")).toBe(true);
  expect(
    readNativeConnector(fixture.saved.connectionId)?.configuration.method,
  ).toBe("api-key");
});
it("performs documented branch-parent CAS updates and rejects stale heads, concurrent409 and create collisions", async () => {
  const fixture = current();
  const { handle, backup, stored } = await prepared();
  const update = handle.backend.updateItem;
  if (!update) throw new Error("Missing native CAS update");
  const input = {
    ...createInput(stored.notes),
    fields: { commit: stored.fields?.commit ?? "" },
  };
  const updated = await update(backup.id, input, handle.session);
  expect(updated.fields?.commit).not.toBe(stored.fields?.commit);
  await expect(update(backup.id, input, handle.session)).rejects.toMatchObject({
    code: "configuration",
  });
  fixture.state.race = true;
  await expect(
    update(
      backup.id,
      { ...input, fields: { commit: updated.fields?.commit ?? "" } },
      handle.session,
    ),
  ).rejects.toMatchObject({ code: "configuration" });
  expect(fixture.state.received.some((row) => row.status === 409)).toBe(true);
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
  const writes = fixture.state.requests.filter((row) => row.method === "POST");
  expect(writes).toHaveLength(3);
  expect(
    new URL(writes[1]?.url ?? "", "https://api.bitbucket.org").searchParams.get(
      "parents",
    ),
  ).toBe(stored.fields?.commit);
});
it("rejects an invalid Source API201 commit reply", async () => {
  const fixture = current();
  const handle = await open();
  fixture.state.corrupt = "write";
  await expect(
    backUpVaultToSecretBackend(handle, "Bad write receipt"),
  ).rejects.toMatchObject({ code: "response" });
  expect(fixture.state.files.size).toBe(1);
});
it("reads the immutable write receipt and refuses success when common-consumer verification sees replaced ciphertext", async () => {
  const fixture = current();
  const handle = await open();
  fixture.state.afterWriteRace = true;
  await expect(
    backUpVaultToSecretBackend(handle, "Immutable receipt"),
  ).rejects.toMatchObject({ code: "response" });
  const reads = fixture.state.requests.filter(
    (row) =>
      row.method === "GET" &&
      /\/src\/[a-f0-9]{40}\/backups\//.test(row.url) &&
      !row.url.includes("format=meta"),
  );
  expect(reads).toHaveLength(2);
  expect(reads[0]?.url).not.toContain(fixture.state.head);
  expect(reads[1]?.url).toContain(fixture.state.head);
});

it.each(["account", "project", "ref"])(
  "refuses changed actual %s identity before backup publication",
  async (corrupt) => {
    const fixture = current();
    fixture.state.corrupt = corrupt;
    await expect(open()).rejects.toThrow();
    expect(
      fixture.state.requests.filter((row) => row.method === "POST"),
    ).toEqual([]);
  },
);
it("preserves account-only verification with optional blank backup fields", async () => {
  const fixture = current();
  const start = fixture.state.requests.length;
  const record = await configureNativeApiConnector(
    { ...fixture.draft, parameters: {} },
    fixture.transport,
  );
  expect(record.configuration.method).toBe("api-key");
  expect(
    loadNativeConnectorRecord(record.connectionId)?.privateState.grants.app,
  ).toMatchObject({
    kind: "api-key",
    accessToken: bitbucketBackupToken,
    scopes: null,
    targetId: "https://api.bitbucket.org",
  });
  expect(fixture.state.requests.slice(start).map((row) => row.url)).toEqual([
    "/2.0/user",
  ]);
});
