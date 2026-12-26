/**
 * A body older than the last write recorded here is a restored backup, and
 * opening it silently would return stale items. A write that fails must not
 * count, or the body would sit one behind the header and never open again.
 *
 * Split from `store.test.ts`, which had grown past its recorded size.
 */
import { overlapCast } from "@opensesame/os-domain";
import { createItem, outsideAccounts } from "@opensesame/vault-core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { kvDelete, kvGet, kvSeams, kvSet } from "../kv.js";
import {
  BODY_PATH,
  HEADER_PATH,
  INDEX_PATH,
  MIGRATION_MARKER_PATH,
  PERSONAL_TOMB,
  tombFileKey,
  vfsFlush,
} from "../vfs.js";
import {
  createVaultWithPasswordForTests,
  unlockVaultWithPasswordForTests,
} from "./password-unlock.test-support.js";
import { ATTEMPTS_KEY, VaultStore } from "./store.js";

vi.setConfig({ testTimeout: 180_000, hookTimeout: 180_000 });
const PASSWORD = "correct horse battery staple";

const HEADER_KEY = tombFileKey(PERSONAL_TOMB, HEADER_PATH);
const BODY_KEY = tombFileKey(PERSONAL_TOMB, BODY_PATH);

/** Lets a test make the durable write fail the way a full disk would. */
const refuseWrites = vi.hoisted(() => ({ on: false }));

const originalKvSeams = { ...kvSeams };
Object.assign(kvSeams, {
  kvSetDurable: async (key: string, value: string) => {
    if (refuseWrites.on) throw new Error("storage refused the write");
    return originalKvSeams.kvSetDurable(key, value);
  },
});

describe("VaultStore rollback detection", () => {
  beforeEach(async () => {
    await vfsFlush();
    kvDelete(ATTEMPTS_KEY);
    kvDelete(HEADER_KEY);
    kvDelete(BODY_KEY);
    kvDelete(tombFileKey(PERSONAL_TOMB, MIGRATION_MARKER_PATH));
    kvDelete(tombFileKey(PERSONAL_TOMB, INDEX_PATH));
  });

  // A restored backup puts back a body the vault has moved past; opening it silently would return stale items.
  it("refuses a body older than the last write recorded here", async () => {
    const store = new VaultStore();
    await createVaultWithPasswordForTests(store, PASSWORD);
    await store.saveItem(createItem("account", "First"));
    const snapshot = kvGet(BODY_KEY);

    await store.saveItem(createItem("account", "Second"));
    store.lock();

    // Put the older file back, exactly as a restore would.
    kvSet(BODY_KEY, overlapCast(snapshot));
    const reopened = new VaultStore();
    await expect(
      unlockVaultWithPasswordForTests(reopened, PASSWORD),
    ).rejects.toThrow(/older/u);
  }, 15_000);

  // A write that fails must not count. If it did, the body would sit one behind
  // the header and the vault would refuse to open next time.
  it("survives a failed write without looking rolled back", async () => {
    const store = new VaultStore();
    await createVaultWithPasswordForTests(store, PASSWORD);
    await store.saveItem(createItem("account", "Kept"));

    refuseWrites.on = true;
    await expect(store.saveItem(createItem("account", "Lost"))).rejects.toThrow(
      /storage refused/u,
    );
    refuseWrites.on = false;

    // The mutation that failed is gone from memory, and what remains still opens.
    await store.saveItem(createItem("account", "After"));
    store.lock();
    const reopened = new VaultStore();
    await unlockVaultWithPasswordForTests(reopened, PASSWORD);
    expect(
      outsideAccounts(reopened.getSnapshot().items).map((item) => item.name),
    ).toEqual(["Kept", "After"]);
  });

  it("opens the body it last wrote", async () => {
    const store = new VaultStore();
    await createVaultWithPasswordForTests(store, PASSWORD);
    await store.saveItem(createItem("account", "Kept"));
    store.lock();

    const reopened = new VaultStore();
    await unlockVaultWithPasswordForTests(reopened, PASSWORD);
    expect(
      outsideAccounts(reopened.getSnapshot().items).map((item) => item.name),
    ).toEqual(["Kept"]);
  });
});
