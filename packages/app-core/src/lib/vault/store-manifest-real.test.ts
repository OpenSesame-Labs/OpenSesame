/**
 * The store path manifest against a real, unlocked vault store: the write
 * the Import sheet makes, end to end.
 */
import {
  type VaultItem,
  createItem,
  outsideAccounts,
  passwordMethod,
} from "@opensesame/vault-core";
import { describe, expect, it } from "vitest";
import {
  planStoreManifest,
  readStoreManifest,
  storeManifestFile,
} from "../../sections/vault/import/store-manifest.js";
import { typePassword } from "../account.test-support.js";
import { vfsFlush } from "../vfs.js";
import {
  PASSWORD,
  clearVault,
  installStoreOperationsFixture,
  unlockedStore,
} from "./store-ops.fixture.js";

installStoreOperationsFixture();

describe("the store path manifest in a real vault", () => {
  it("exports, and importing it twice into another vault never duplicates", async () => {
    const source = await unlockedStore();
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

    const target = await unlockedStore();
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
    const store = await unlockedStore();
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

    await store.unlock(PASSWORD);
    const after = store.getSnapshot();
    expect(outsideAccounts(after.items).map((item) => item.name)).toEqual([
      "Payroll",
    ]);
    expect(after.folders).toEqual([]);
    expect(storeManifestFile(after.items, after.folders).count).toBe(1);
  });
});
