import { readFileSync } from "node:fs";
import {
  type VaultItem,
  createItem,
  emptyBody,
  outsideAccounts,
  passwordMethod,
  syncInstalledTypes,
} from "@opensesame/vault-core";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  planStoreManifest,
  readStoreManifest,
  storeManifestFile,
} from "../../sections/vault/import/store-manifest.js";
import { typePassword } from "../account.test-support.js";
import { kvSeams } from "../kv.js";
import { vfsFlush, vfsSeams } from "../vfs.js";
import { bodyBeforeWrite } from "./body-edits.js";
import { resolveItemPath } from "./item-path.js";
import type { VaultStore } from "./store.js";
import { bodyPortOf } from "./store-device-key.js";
import {
  clearVault,
  installStoreOperationsFixture,
  newStore,
  passkeyStore,
} from "./store-ops.fixture.js";

/** Installed type timestamps (ADR 0144) and staged folders must survive
 * successful writes and roll back with the rest of the body on failure. */

const LOCK = readFileSync(
  new URL(
    "../../../../../marketplace/item-types/optional/combination-lock.json",
    import.meta.url,
  ),
  "utf8",
);
const LOCK_ID = "combination-lock";

installStoreOperationsFixture();
afterEach(() => {
  vi.restoreAllMocks();
  syncInstalledTypes({});
});

async function reopen(store: VaultStore) {
  store.lock();
  syncInstalledTypes({});
  const next = newStore();
  await next.unlockWithPasskey();
  return next;
}

async function flush(store: VaultStore) {
  await store.flushPendingWrites();
  await vfsFlush();
}

async function installed() {
  const store = await passkeyStore();
  expect((await store.installItemTypeDefinition(LOCK)).ok).toBe(true);
  const stamped = bodyPortOf(store).body().itemTypesAt?.[LOCK_ID];
  expect(stamped).toMatch(/^\d{4}-/);
  await flush(store);
  return { store, stamps: { [LOCK_ID]: stamped } };
}

describe("itemTypesAt across an unlock", () => {
  it("is restored with the item types when the vault opens again", async () => {
    const { store, stamps } = await installed();
    const body = bodyPortOf(await reopen(store)).body();
    expect(Object.keys(body.itemTypes ?? {})).toEqual([LOCK_ID]);
    expect(body.itemTypesAt).toEqual(stamps);
  });

  it("survives the next write: the stamp is not dropped from the sealed file", async () => {
    const { store, stamps } = await installed();
    const next = await reopen(store);
    await next.addFolder("Later");
    await flush(next);
    expect(bodyPortOf(await reopen(next)).body().itemTypesAt).toEqual(stamps);
  });
});

describe("itemTypesAt when a write fails", () => {
  it("bodyBeforeWrite keeps it", () => {
    const itemTypesAt = { [LOCK_ID]: "2026-10-04T00:00:00.000Z" };
    const body = {
      ...emptyBody(),
      itemTypes: { [LOCK_ID]: LOCK },
      itemTypesAt: { ...itemTypesAt },
    };
    expect(bodyBeforeWrite(body).itemTypesAt).toEqual(itemTypesAt);
  });

  it("a failed seal puts the stamps back with the body", async () => {
    const { store, stamps } = await installed();
    vi.spyOn(vfsSeams, "writeRaw").mockRejectedValue(new Error("disk full"));
    await expect(store.addFolder("Never")).rejects.toThrow("disk full");
    const body = bodyPortOf(store).body();
    expect(body.folders).toEqual([]);
    expect(body.itemTypesAt).toEqual(stamps);
  });
});

it("rolls back a staged folder on write failure and persists it with the item on retry", async () => {
  const store = await passkeyStore();
  const resolved = resolveItemPath("./test/login", null, []);
  const item = {
    ...createItem("note", resolved.name),
    folderId: resolved.folderId,
  };
  const write = vi
    .spyOn(kvSeams, "kvSetDurable")
    .mockRejectedValue(new Error("Test storage full"));
  await expect(store.saveItem(item, resolved.folder)).rejects.toThrow(
    "storage full",
  );
  expect(store.getSnapshot().folders).toEqual([]);
  expect(store.getSnapshot().items).toEqual([]);
  write.mockRestore();

  await store.saveItem(item, resolved.folder);
  const { folders, items } = (await reopen(store)).getSnapshot();
  expect(folders).toEqual([resolved.folder]);
  expect(items[0]).toMatchObject({
    name: "login",
    folderId: resolved.folderId,
  });
});

/**
 * The store path manifest against a real, unlocked vault store: the write
 * the Import sheet makes, end to end.
 */

describe("the store path manifest in a real vault", () => {
  it("exports, and importing it twice into another vault never duplicates", async () => {
    const source = await passkeyStore();
    const dev = await source.addFolder("Dev");
    const login = createItem("account", "GitHub");
    login.username = "octo";
    const method = passwordMethod(login);
    if (method) typePassword(method, "hunter2-but-longer"); // gitleaks:allow -- fixture
    await source.saveItem({ ...login, folderId: dev.id });
    const secret = createItem("secret", "Deploy hook");
    secret.value = "whsec_fixture"; // gitleaks:allow -- fixture
    await source.saveItem(secret);
    const snapshot = source.getSnapshot();
    const file = storeManifestFile(snapshot.items, snapshot.folders);
    await source.flushPendingWrites();
    source.lock();
    await vfsFlush();
    clearVault();

    const target = await passkeyStore();
    const entries = readStoreManifest(JSON.parse(file.text));
    expect(entries).toHaveLength(2);
    if (entries === null) return;

    for (const round of [1, 2]) {
      const { items, folders } = target.getSnapshot();
      const plan = planStoreManifest(entries, items, folders);
      if (round === 2) {
        expect(plan).toMatchObject({ adds: [], updates: [], unchanged: 2 });
      }
      await target.applyManifestMerge(plan);
    }

    const after = target.getSnapshot();
    expect(
      outsideAccounts(after.items)
        .map((item) => item.name)
        .sort(),
    ).toEqual(["Deploy hook", "GitHub"]);
    expect(after.folders.map((folder) => folder.name)).toEqual(["Dev"]);
    const github = after.items.find((item) => item.name === "GitHub");
    expect(github).toMatchObject({ kind: "account", username: "octo" });
    expect(github?.folderId).toBe(after.folders[0]?.id);
  });
});

describe("a vault that loaded the retired sample data", () => {
  it("drops the flagged items on the next unlock and keeps the rest", async () => {
    const store = await passkeyStore();
    const demoFolder = await store.addFolder("Sample data");
    const real = createItem("account", "Payroll");
    real.username = "ada";
    await store.saveItem(real);
    for (const name of ["GitHub", "Bank"]) {
      // SAFETY: sample is the retired flag this fixture preserves on an otherwise checked login item.
      const demo = {
        ...createItem("account", name),
        folderId: demoFolder.id,
        sample: true,
      } as VaultItem;
      await store.saveItem(demo);
    }
    expect(outsideAccounts(store.getSnapshot().items)).toHaveLength(3);
    await store.flushPendingWrites();
    store.lock();

    await store.unlockWithPasskey();
    const after = store.getSnapshot();
    expect(outsideAccounts(after.items).map((item) => item.name)).toEqual([
      "Payroll",
    ]);
    expect(after.folders).toEqual([]);
    expect(storeManifestFile(after.items, after.folders).count).toBe(1);
  });
});
