import { overlapCast } from "@opensesame/os-domain";
import { mintVaultKey, vaultSealBinding } from "@opensesame/vault-core";
import { afterEach, expect, it, onTestFinished, vi } from "vitest";
import { configureHost } from "../host.js";
import { createTestHost } from "../test-host.js";
import { webLocksDouble } from "./__tests__/web-locks-double.js";
import { forgetAtRestKeyForTest } from "./at-rest/key.js";
import { makeOpfs } from "./duress/wipe/fake-opfs.test-support.js";
import {
  loadGuestGithubApp,
  removeGuestGithubApp,
  reserveGuestGithubItemId,
  saveGuestGithubApp,
} from "./github-app-guest.js";
import { newGuestVaultId } from "./guest-vault-id.js";
import * as kv from "./kv.js";
import { installTestPasskeys } from "./vault/passkey.test-support.js";
import { vaultStore } from "./vault/store.js";
import * as vfs from "./vfs.js";
import { GUEST_DELETE_JOURNAL } from "./vfs-guest-deletion.js";
import { registerPersistedTomb } from "./vfs-registry.js";

const path = "config/credential";

afterEach(async () => {
  vaultStore.lock();
  await vfs.vfsFlush();
  await kv.kvFlush();
  vi.restoreAllMocks();
  kv.kvForgetAll();
  forgetAtRestKeyForTest();
  configureHost(createTestHost());
});

function installGuestHost(
  originFiles?: () => Promise<FileSystemDirectoryHandle>,
) {
  configureHost(createTestHost({ locks: webLocksDouble(), originFiles }));
}

function installStorage() {
  const root = makeOpfs();
  installGuestHost(async () => overlapCast(root));
  return root;
}

async function savedGuest() {
  const root = installStorage();
  const tomb = newGuestVaultId();
  onTestFinished(() => vfs.lockTomb(tomb));
  const { vaultKey, rawVaultKey } = await mintVaultKey();
  rawVaultKey.fill(0);
  vfs.unlockTomb(tomb, vaultKey);
  const journalKey = vfs.tombFileKey(tomb, GUEST_DELETE_JOURNAL);
  const blob = await vfs.vfsSeams.seal(
    vaultKey,
    { v: 1, idle: true },
    vaultSealBinding(tomb, GUEST_DELETE_JOURNAL),
  );
  await kv.kvSetDurable(journalKey, JSON.stringify(blob));
  await vfs.writeFile(tomb, path, new TextEncoder().encode("secret"));
  function recover() {
    vfs.lockTomb(tomb);
    kv.kvForgetAll();
    vfs.unlockTomb(tomb, vaultKey);
    return vfs.recoverGuestDeletion(tomb, () => {});
  }
  const file = vfs.tombFileKey(tomb, path);
  const journal = kv.kvFileName(journalKey);
  return { root, tomb, recover, journal, file };
}

it.each(["before", "after"])(
  "recovers an interrupted deletion %s the file was removed",
  async (boundary) => {
    const { tomb, recover, file } = await savedGuest();
    const remove = vfs.vfsSeams.deleteRawGuarded;
    if (!remove) throw new Error("Missing guarded delete");
    const message = "interrupted deletion";
    let interrupted = false;
    vi.spyOn(vfs.vfsSeams, "deleteRawGuarded").mockImplementation(
      async (key, check) => {
        if (!interrupted && key === file) {
          interrupted = true;
          if (boundary === "after") await remove(key, check);
          throw new Error(message);
        }
        return remove(key, check);
      },
    );
    await expect(vfs.deleteFile(tomb, path)).rejects.toThrow(message);
    await recover();
    expect(await vfs.listDir(tomb, "config")).toEqual([]);
    await expect(vfs.readFile(tomb, path)).rejects.toMatchObject({
      code: "not-found",
    });
  },
);

it("keeps a valid idle journal if opening a replacement fails", async () => {
  const { root, tomb, recover, journal, file } = await savedGuest();
  const before = root.files.get(journal);
  const handle = await root.getFileHandle(journal);
  const open = vi.spyOn(root, "getFileHandle");
  vi.spyOn(handle, "createWritable").mockRejectedValueOnce(new Error("quota"));
  await expect(vfs.deleteFile(tomb, path)).rejects.toThrow("quota");
  expect(open).toHaveBeenCalledWith(
    journal,
    expect.objectContaining({ create: true }),
  );
  expect(root.files.get(journal)).toBe(before);
  await recover();
  await vfs.vfsSeams.refreshRaw?.(file, 65536);
  expect(new TextDecoder().decode(await vfs.readFile(tomb, path))).toBe(
    "secret",
  );
});

const guest = "guest_43be154c-4934-4d7f-ab3b-2216e834132c";
const header = vfs.tombFileKey(guest, vfs.HEADER_PATH);
const headerText = "protected header fixture";

async function expectHeaderPreserved() {
  await expect(
    registerPersistedTomb(guest, () => {}, crypto.randomUUID()),
  ).rejects.toThrow(/already exists/i);
  expect(kv.kvGet(header)).toBe(headerText);
  expect(kv.kvGet(vfs.TOMBS_REGISTRY_KEY)).toBeNull();
}

it("never reserves a guest tomb over a physical protected header missing from the registry", async () => {
  kv.kvForgetAll();
  kv.kvSet(header, headerText);
  await expectHeaderPreserved();
});

it("refreshes a protected physical header missing from this tab's cache", async () => {
  forgetAtRestKeyForTest();
  const root = installStorage();
  await kv.kvSetDurable(header, headerText);
  const name = kv.kvFileName(header);
  const physicalHeader = root.files.get(name);
  expect(physicalHeader).toBeDefined();
  kv.kvForgetAll();
  expect(kv.kvGet(header)).toBeNull();
  await expectHeaderPreserved();
  expect(root.files.get(name)).toBe(physicalHeader);
});

async function guestApp() {
  installGuestHost();
  vaultStore.lock();
  await vfs.vfsFlush();
  kv.kvForgetAll();
  await vaultStore.createGuest();
  const tomb = vaultStore.activeTomb();
  const app = {
    id: "12",
    key: "github-oauth",
    displayName: "Example",
    htmlUrl: null,
    ownerLogin: null,
    ownerType: null,
    installedByLogin: null,
    installations: [],
  };
  const appItems = () =>
    vaultStore
      .getSnapshot()
      .items.filter(
        (item) => item.kind === "secret" && item.name === app.displayName,
      );
  return { app, tomb, appItems };
}

it("reuses the original item after a body commit reports an index failure", async () => {
  const { app, tomb, appItems } = await guestApp();
  installTestPasskeys();
  await vaultStore.enrollPasskey();
  const itemId = reserveGuestGithubItemId();
  const write = vfs.vfsSeams.writeRawGuarded;
  if (!write) throw new Error("Missing guarded write");
  let fail = true;
  vi.spyOn(vfs.vfsSeams, "writeRawGuarded").mockImplementation(
    async (key, ...args) => {
      if (fail && key === vfs.tombFileKey(tomb, vfs.INDEX_PATH)) {
        fail = false;
        throw new Error("index unavailable");
      }
      return write(key, ...args);
    },
  );
  await expect(
    saveGuestGithubApp(app, "private-key", () => {}, itemId),
  ).rejects.toThrow("index unavailable");
  await saveGuestGithubApp(app, "private-key", () => {}, itemId);
  expect(appItems()).toHaveLength(1);
  await removeGuestGithubApp();
  expect(await loadGuestGithubApp(tomb, () => {})).toBeNull();
});

it("does not purge an item edited after a failed removal", async () => {
  const { app, tomb, appItems } = await guestApp();
  await saveGuestGithubApp(app, "original", () => {});
  vi.spyOn(vaultStore, "purgeItemIfUnchanged").mockRejectedValueOnce(
    new Error("storage unavailable"),
  );
  await expect(removeGuestGithubApp()).rejects.toThrow("storage unavailable");
  const [item] = appItems();
  if (item?.kind !== "secret") throw new Error("Missing App item");
  await vaultStore.saveItems([{ ...item, value: "edited" }]);
  expect(await loadGuestGithubApp(tomb, () => {})).toMatchObject({ id: "12" });
  expect(
    vaultStore.getSnapshot().items.find((entry) => entry.id === item.id),
  ).toMatchObject({ value: "edited" });
});
