import { createItem } from "@opensesame/vault-core";
import { describe, expect, it } from "vitest";
import { VaultCorruptError, type VaultStore } from "./store.js";
import type { SealedSnapshot } from "./store-merge.js";
import {
  installStoreOperationsFixture,
  newStore,
  passkeyStore,
} from "./store-ops.fixture.js";

installStoreOperationsFixture();

function input(snapshot: SealedSnapshot) {
  return {
    tomb: snapshot.tomb,
    createdAt: snapshot.header.createdAt,
    body: snapshot.body,
    rev: snapshot.rev,
  };
}

async function unlockedWith(...names: string[]) {
  const store = await passkeyStore();
  const ids: string[] = [];
  for (const name of names) {
    const item = createItem("note", name);
    ids.push(item.id);
    await store.saveItem(item);
  }
  return { store, ids };
}

const names = (store: VaultStore) =>
  store
    .getSnapshot()
    .items.map((item) => item.name)
    .sort();

describe("VaultStore.mergeSnapshot", () => {
  it("does not bring back an item purged after the snapshot was taken", async () => {
    const { store, ids } = await unlockedWith("a", "b");
    const before = await store.sealedSnapshot();
    await store.purgeItem(ids[0] ?? "");
    const merge = await store.mergeSnapshot(input(before));
    expect(merge).toEqual({ localChanged: false, remoteBehind: true });
    expect(names(store)).toEqual(["b"]);
  });

  it("takes in what only the snapshot holds and reports nothing to push back", async () => {
    const { store } = await unlockedWith("a", "b");
    const peer = newStore();
    await peer.unlockWithPasskey();
    const remote = await peer.sealedSnapshot();
    // This device loses "b" without a purge: the other device still has it.
    const kept = store.getSnapshot().items.filter((item) => item.name === "a");
    await store.replaceAll(kept, []);
    const merge = await store.mergeSnapshot(input(remote));
    expect(merge).toEqual({ localChanged: true, remoteBehind: false });
    expect(names(store)).toEqual(["a", "b"]);
  });

  it("is a no-op against its own latest snapshot", async () => {
    const { store } = await unlockedWith("a");
    const { rev } = await store.sealedSnapshot();
    const merge = await store.mergeSnapshot(
      input(await store.sealedSnapshot()),
    );
    expect(merge).toEqual({ localChanged: false, remoteBehind: false });
    expect((await store.sealedSnapshot()).rev).toBe(rev);
  });

  it.each([
    ["a snapshot of another vault", () => ({ createdAt: "1999-01-01" })],
    [
      "a snapshot whose revision disagrees with its sealed body",
      (rev: number) => ({ rev: rev + 1 }),
    ],
    ["a body sealed for a different tomb path", () => ({ tomb: "project-x" })],
  ] as const)("refuses %s", async (_, patch) => {
    const { store } = await unlockedWith("a");
    const snapshot = input(await store.sealedSnapshot());
    await expect(
      store.mergeSnapshot({ ...snapshot, ...patch(snapshot.rev) }),
    ).rejects.toBeInstanceOf(VaultCorruptError);
  });
});
