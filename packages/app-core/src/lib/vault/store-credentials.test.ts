/** ADR 0179. Account methods persist as individual entries with independent lifecycles. */
import {
  type AccountItem,
  type CredentialItem,
  type LoginMethod,
  type VaultBody,
  type VaultItem,
  boundCredentials,
  createCredential,
  createItem,
  importVaultKey,
  manualPassword,
  openJson,
  outsideAccounts,
  resolveAccounts,
  unboundCredentials,
  vaultSealBinding,
} from "@opensesame/vault-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BODY_PATH, PERSONAL_TOMB, readSealedFile, vfsFlush } from "../vfs.js";
import { testVaultKey } from "./passkey.test-support.js";
import type { VaultStore } from "./store.js";
import {
  installStoreOperationsFixture,
  passkeyStore,
} from "./store-ops.fixture.js";

installStoreOperationsFixture();
let store: VaultStore;
beforeEach(async () => {
  store = await passkeyStore();
});
afterEach(() => {
  vi.restoreAllMocks();
});

const apiKey = (id: string, header = "X-Api-Key"): LoginMethod => ({
  id,
  type: "api-key",
  key: `key-${id}`,
  header,
});

async function saveAccount(name: string, ...extra: LoginMethod[]) {
  const base = createItem("account", name);
  const account = { ...base, methods: [...base.methods, ...extra] };
  await store.saveItem(account);
  return account;
}
const billing = (...keys: LoginMethod[]) => saveAccount("Billing", ...keys);

async function withSpare() {
  const account = await billing();
  const own = createCredential(apiKey("k9"), "Spare", null);
  await store.saveItem(own);
  return { account, own };
}

const items = () => store.getSnapshot().items;
const unbound = () => unboundCredentials(items());
const methodTypes = (id: string) => accountIn(id).methods.map((m) => m.type);
const methodIds = (id: string) => accountIn(id).methods.map((m) => m.id);

function accountIn(id: string): AccountItem {
  const found = items().find((item) => item.id === id);
  if (found?.kind !== "account") throw new Error(`no account ${id}`);
  return found;
}

function credentials(): CredentialItem[] {
  return items().filter(
    (item): item is CredentialItem => item.kind === "credential",
  );
}

function credential(id: string) {
  const item = credentials().find((c) => c.id === id);
  if (!item) throw new Error(`no credential ${id}`);
  return item;
}

async function sealedBody(): Promise<VaultBody> {
  await store.flushPendingWrites();
  await vfsFlush();
  const header = store.getSnapshot().header;
  const sealed = readSealedFile(PERSONAL_TOMB, BODY_PATH);
  if (!header || !sealed) throw new Error("nothing was written");
  const key = await importVaultKey(await testVaultKey(header));
  return openJson<VaultBody>(
    key,
    sealed,
    vaultSealBinding(PERSONAL_TOMB, BODY_PATH),
  );
}

describe("an account's credentials are entries of their own", () => {
  it("keeps each method as a credential, and the sealed account holds none", async () => {
    const account = await billing(apiKey("k1"));

    expect(methodTypes(account.id)).toEqual(["password", "api-key"]);
    expect(credentials().map((c) => c.name)).toEqual([
      "Billing · Password",
      "Billing · API key",
    ]);
    expect(outsideAccounts(items())).toHaveLength(1);

    const body = await sealedBody();
    const sealed = body.items.find((item) => item.id === account.id);
    expect(sealed?.kind === "account" && sealed.methods).toEqual([]);
    expect(
      body.items.filter((item) => item.kind === "credential"),
    ).toHaveLength(2);
  });

  it("survives a lock and an unlock, in order", async () => {
    const account = await billing(apiKey("k1"));
    await store.flushPendingWrites();
    store.lock();
    await store.unlockWithPasskey();
    expect(methodIds(account.id)).toEqual(
      account.methods.map((method) => method.id),
    );
  });

  it("moves a removed method to the trash, where it can be restored", async () => {
    const account = await billing(apiKey("k1"));

    const held = accountIn(account.id);
    await store.saveItem({
      ...held,
      methods: held.methods.filter((method) => method.id !== "k1"),
    });
    expect(methodTypes(account.id)).toEqual(["password"]);
    const gone = credential("k1");
    expect(gone.deletedAt).not.toBeNull();
    expect(gone.accountId).toBe(account.id);

    await store.restoreItem("k1");
    expect(methodTypes(account.id)).toEqual(["password", "api-key"]);
  });

  it("follows its account into the trash and out, but not one removed before", async () => {
    const account = await billing(apiKey("k1"), apiKey("k2", "X-B"));
    await store.trashItem("k2");
    await store.trashItem(account.id);
    expect(credentials().every((c) => c.deletedAt !== null)).toBe(true);

    await store.restoreItem(account.id);
    const active = credentials().filter((c) => c.deletedAt === null);
    const ids = active.map((c) => c.id).sort();
    expect(ids).toEqual([account.methods[0]?.id, "k1"].sort());
    expect(credential("k2").deletedAt).not.toBe(null);
  });

  it("is purged with its account, and a purge that reaches another device cannot bring it back", async () => {
    const account = await billing(apiKey("k1"));
    await store.trashItem(account.id);
    await store.purgeItem(account.id);
    expect(items()).toEqual([]);
    const body = await sealedBody();
    expect(Object.keys(body.tombstones?.items ?? {}).sort()).toEqual(
      [account.id, "k1", account.methods[0]?.id].sort(),
    );
  });

  it("empties the trash of a trashed account and its credentials together", async () => {
    const account = await billing(apiKey("k1"));
    await store.trashItem(account.id);
    await store.emptyTrash();
    expect(items()).toEqual([]);
  });

  it("follows the account's name, and keeps a name a person gave", async () => {
    const account = await billing(apiKey("k1"));
    const key = credential("k1");
    await store.saveItem({ ...key, name: "Prod key" });

    const held = accountIn(account.id);
    await store.saveItem({ ...held, name: "Invoicing" });
    expect(credential("k1").name).toBe("Prod key");
    const password = credential(account.methods[0]?.id ?? "");
    expect(password.name).toBe("Invoicing · Password");
  });

  it("leaves another account's credential alone when a method carries its id", async () => {
    const first = await saveAccount("First", apiKey("shared"));
    const second = await saveAccount("Second", apiKey("shared", "X-Other"));

    expect(boundCredentials(items(), first.id)).toHaveLength(2);
    const ids = credentials().map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(credential("shared").accountId).toBe(first.id);
    expect(methodTypes(second.id)).toContain("api-key");
  });

  it("does not overwrite a note whose id a method names", async () => {
    const note = createItem("note", "A note");
    await store.saveItem(note);
    await billing(apiKey(note.id));
    expect(items().find((item) => item.id === note.id)?.kind).toBe("note");
    expect(
      credentials().filter((c) => c.method.type === "api-key"),
    ).toHaveLength(1);
  });
});

describe("a credential kept on its own", () => {
  it("is saved, listed and unbound", async () => {
    const own = createCredential(
      manualPassword("p1", "pw-1", new Date().toISOString()),
      "Generated",
    );
    await store.saveItem(own);
    expect(unbound()).toHaveLength(1);
    expect(items()[0]).toMatchObject({
      kind: "credential",
      accountId: null,
      name: "Generated",
    });
  });

  it("binds to an account and becomes one of its methods, named after it", async () => {
    const { account, own } = await withSpare();

    await store.saveItem({ ...own, accountId: account.id });
    expect(methodIds(account.id)).toContain("k9");
    expect(credential("k9").name).toBe("Billing · API key");
  });

  it("keeps a name its person gave when it binds", async () => {
    const account = await billing();
    await store.saveItem(
      createCredential(apiKey("k9"), "Prod key", account.id),
    );
    expect(credential("k9").name).toBe("Prod key");
  });

  it("unbinds without losing a value, and the account no longer lists it", async () => {
    const account = await billing(apiKey("k1"));
    const key = credential("k1");
    await store.saveItem({ ...key, accountId: null });

    expect(methodIds(account.id)).not.toContain("k1");
    const freed = unbound();
    expect(freed.map((c) => c.id)).toEqual(["k1"]);
    expect(freed[0]?.method).toMatchObject({ key: "key-k1" });
  });

  it("will not bind to an account that is not there or is in the trash", async () => {
    const { account, own } = await withSpare();
    const bind = (accountId: string) => store.saveItem({ ...own, accountId });
    await expect(bind("nope")).rejects.toThrow("no longer there");
    await store.trashItem(account.id);
    await expect(bind(account.id)).rejects.toThrow("no longer there");
    expect(credential("k9").accountId).toBeNull();
  });

  it("reads as unbound when its account is purged, without rewriting anything", async () => {
    const account = await billing(apiKey("k1"));
    await store.trashItem(account.id);
    await store.restoreItem("k1");
    // k1 is back while its account is still in the trash: nothing opens with it.
    expect(unbound().map((c) => c.id)).toEqual(["k1"]);
  });
});

describe("an account that takes a credential kept on its own", () => {
  it("binds it in one write, with no copy, and the account lists it", async () => {
    const { account, own } = await withSpare();

    const held = accountIn(account.id);
    await store.saveItems([
      { ...held, methods: held.methods },
      { ...own, accountId: account.id },
    ]);

    expect(methodIds(account.id)).toContain("k9");
    expect(credentials().filter((c) => c.id === "k9")).toHaveLength(1);
    expect(credentials()).toHaveLength(2);
    expect(unbound()).toEqual([]);
  });
});

describe("what a surface reads", () => {
  it("resolves accounts on the snapshot and nowhere else", async () => {
    const account = await billing(apiKey("k1"));
    const raw = store.getSnapshot().rawItems ?? [];
    const matches = ({ id }: VaultItem) => id === account.id;
    expect(raw.find(matches)).toMatchObject({ methods: [] });
    expect(resolveAccounts(raw).find(matches)).toMatchObject({
      methods: expect.any(Array),
    });
  });
});
