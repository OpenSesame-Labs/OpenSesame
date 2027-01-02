/** ADR 0179. Account methods persist as individual entries with independent lifecycles. */
import {
  type AccountItem,
  type LoginMethod,
  type VaultBody,
  type VaultItem,
  boundCredentials,
  createCredential,
  createItem,
  importVaultKey,
  itemTypeId,
  manualPassword,
  openJson,
  outsideAccounts,
  passwordMethod,
  produceAccountPassword,
  resolveAccounts,
  unboundCredentials,
  vaultSealBinding,
} from "@opensesame/vault-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { typePassword } from "../account.test-support.js";
import { kvSeams } from "../kv.js";
import { BODY_PATH, PERSONAL_TOMB, readSealedFile, vfsFlush } from "../vfs.js";
import { newItemDraft } from "./new-draft.js";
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

async function trashBilling() {
  const account = await billing(apiKey("k1"));
  await store.trashItem(account.id);
  return account;
}

async function withSpare() {
  const account = await billing();
  const own = createCredential(apiKey("k9"), "Spare", null);
  await store.saveItem(own);
  return { account, own };
}

async function reopen() {
  store.lock();
  expect(items()).toEqual([]);
  await store.unlockWithPasskey();
}

const rawItems = () => store.getSnapshot().rawItems ?? [];
const items = () => store.getSnapshot().items;
const unbound = () => unboundCredentials(items());
const methodTypes = (id: string) => accountIn(id).methods.map((m) => m.type);
const itemById = (id: string, source: readonly VaultItem[] = items()) =>
  source.find((item) => item.id === id);
const methodIds = (id: string) => accountIn(id).methods.map((m) => m.id);

function accountIn(id: string): AccountItem {
  const found = itemById(id);
  if (found?.kind !== "account") throw new Error(`no account ${id}`);
  return found;
}

function credentials(source: readonly VaultItem[] = items()) {
  return source.filter((item) => item.kind === "credential");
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
  const binding = vaultSealBinding(PERSONAL_TOMB, BODY_PATH);
  return openJson<VaultBody>(key, sealed, binding);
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
    const sealed = itemById(account.id, body.items);
    expect(sealed?.kind === "account" && sealed.methods).toEqual([]);
    expect(credentials(body.items)).toHaveLength(2);
  });

  it("survives a lock and an unlock, in order", async () => {
    const account = await billing(apiKey("k1"));
    await store.flushPendingWrites();
    await reopen();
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
    const account = await trashBilling();
    await store.purgeItem(account.id);
    expect(items()).toEqual([]);
    const body = await sealedBody();
    expect(Object.keys(body.tombstones?.items ?? {}).sort()).toEqual(
      [account.id, "k1", account.methods[0]?.id].sort(),
    );
  });

  it("empties the trash of a trashed account and its credentials together", async () => {
    await trashBilling();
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
    expect(itemById(note.id)?.kind).toBe("note");
    expect(
      credentials().filter((c) => c.method.type === "api-key"),
    ).toHaveLength(1);
  });
});

describe("a credential kept on its own", () => {
  it("is saved, listed and unbound", async () => {
    const method = manualPassword("p1", "pw-1", new Date().toISOString());
    await store.saveItem(createCredential(method, "Generated"));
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
    await trashBilling();
    await store.restoreItem("k1");
    // k1 is back while its account is still in the trash: nothing opens with it.
    expect(unbound().map((c) => c.id)).toEqual(["k1"]);
  });
});

describe("an account that takes a credential kept on its own", () => {
  it("binds it in one write, with no copy, and the account lists it", async () => {
    const { account, own } = await withSpare();

    const held = accountIn(account.id);
    await store.saveItems([{ ...held }, { ...own, accountId: account.id }]);

    expect(methodIds(account.id)).toContain("k9");
    expect(credentials().filter((c) => c.id === "k9")).toHaveLength(1);
    expect(credentials()).toHaveLength(2);
    expect(unbound()).toEqual([]);
  });
});

describe("what a surface reads", () => {
  it("resolves accounts on the snapshot and nowhere else", async () => {
    const account = await billing(apiKey("k1"));
    const raw = rawItems();
    expect(itemById(account.id, raw)).toMatchObject({ methods: [] });
    expect(itemById(account.id, resolveAccounts(raw))).toMatchObject({
      methods: expect.any(Array),
    });
  });
});

function accountDraft(name: string): AccountItem {
  const item = newItemDraft("account", name);
  if (item.kind !== "account") throw new Error("Not an account draft");
  return item;
}

describe("creating an account through the application draft", () => {
  it.each(["generated", "entered"] as const)(
    "keeps the %s password as one bound password item through a lock and unlock",
    async (source) => {
      const account = accountDraft("Billing");
      const method = passwordMethod(account);
      if (!method) throw new Error("Draft has no password");
      if (source === "entered") typePassword(method, "person-entered-password");
      const produced = produceAccountPassword(account);
      expect(produced).toMatchObject(
        source === "generated"
          ? { status: "slotted", head: expect.stringMatching(/^.{20}$/) }
          : { status: "ok", password: "person-entered-password" },
      );

      await store.saveItem(account);
      const raw = rawItems();
      expect(raw).toHaveLength(2);
      expect(itemById(account.id, raw)).toMatchObject({
        kind: "account",
        methods: [],
      });
      const [credential] = credentials(raw);
      expect(credential).toMatchObject({
        id: method.id,
        kind: "credential",
        accountId: account.id,
        method,
      });
      if (!credential) throw new Error("Password item was not created");
      expect(itemTypeId(credential)).toBe("password");
      expect((await sealedBody()).items).toEqual(raw);

      await reopen();
      expect(store.getSnapshot().rawItems).toEqual(raw);
      const reopened = accountIn(account.id);
      expect(reopened.methods).toEqual([method]);
      expect(produceAccountPassword(reopened)).toEqual(produced);
    },
  );

  it("creates only the account when its draft password is removed", async () => {
    const account = accountDraft("Passwordless");
    account.methods = [];
    await store.saveItem(account);
    const expected = { id: account.id, kind: "account", methods: [] };
    expect(rawItems()).toEqual([expect.objectContaining(expected)]);
    await reopen();
    expect(items()).toHaveLength(1);
    expect(items()[0]).toMatchObject(expected);
  });

  it("leaves neither an account nor an orphan password after a refused sealed write", async () => {
    await store.saveItem(accountDraft("Kept"));
    const previous = rawItems();
    const before = await sealedBody();
    const lost = accountDraft("Lost");
    const message = "storage refused the write";
    const failure = vi
      .spyOn(kvSeams, "kvSetDurable")
      .mockRejectedValue(new Error(message));
    await expect(store.saveItem(lost)).rejects.toThrow(message);
    failure.mockRestore();

    expect(rawItems()).toEqual(previous);
    expect((await sealedBody()).items).toEqual(before.items);
    await reopen();
    expect(rawItems()).toEqual(previous);

    // Retrying creates both entries once, rather than leaving a stray credential.
    await store.saveItem(lost);
    const raw = rawItems();
    expect(raw).toHaveLength(4);
    expect(raw.filter((item) => item.id === lost.id)).toHaveLength(1);
    const bound = credentials(raw).filter((c) => c.accountId === lost.id);
    expect(bound).toHaveLength(1);
  });
});
