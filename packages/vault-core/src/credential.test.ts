import { describe, expect, it } from "vitest";
import {
  type AccountItem,
  type LoginMethod,
  manualPassword,
} from "./account.js";
import {
  boundCredentialName,
  boundCredentials,
  createCredential,
  credentialTypeId,
  isCredentialTypeId,
  listedItems,
  loginMethodTypeOf,
  resolveAccounts,
} from "./credential.js";
import { extractEmbeddedMethods, splitAccount } from "./credential-split.js";
import { itemTypeId } from "./item-types.js";
import { type VaultItem, createItem } from "./model.js";

const T0 = "2026-01-01T00:00:00.000Z";
const T1 = "2026-01-02T00:00:00.000Z";
const T2 = "2026-01-03T00:00:00.000Z";

function account(id: string, name = "Billing", updatedAt = T0): AccountItem {
  const base = createItem("account", name);
  return { ...base, id, createdAt: T0, updatedAt, methods: [] };
}

const apiKey = (id: string, header = "X-Api-Key", key = "k1"): LoginMethod => ({
  id,
  type: "api-key",
  key,
  header,
});
const token = (id: string): LoginMethod => ({
  id,
  type: "token",
  token: "t1",
  expiresAt: "2027-01-31T00:00:00Z",
});
const password = (id = "a:p", secret = "pw"): LoginMethod =>
  manualPassword(id, secret, T0);

function billing(changes: Partial<AccountItem> = {}) {
  return {
    ...account("a", changes.name),
    ...changes,
    methods: changes.methods ?? [password()],
  };
}
const split = (methods = [password()]) =>
  splitAccount([], billing({ methods }), T1);

const byId = (items: readonly VaultItem[], id: string) =>
  items.find((item) => item.id === id);
const ids = (items: readonly VaultItem[]) => items.map((item) => item.id);

function resolved(items: readonly VaultItem[]) {
  const found = byId(resolveAccounts(items), "a");
  if (found?.kind !== "account") throw new Error("no account");
  return found;
}

const methodsOf = (items: readonly VaultItem[]) =>
  resolved(items).methods.map((method) => method.id);

function removeKey() {
  const items = split([password(), apiKey("a:k")]);
  const editing = resolved(items);
  const methods = editing.methods.filter((method) => method.id !== "a:k");
  return splitAccount(items, { ...editing, methods }, T2);
}

describe("credential types", () => {
  it("names one item type per login method type, and reads them back", () => {
    expect(credentialTypeId("oauth")).toBe("oauth-client");
    expect(credentialTypeId("api-key")).toBe("api-key");
    expect(loginMethodTypeOf("oauth-client")).toBe("oauth");
    expect(loginMethodTypeOf("secret")).toBeUndefined();
    expect(isCredentialTypeId("token")).toBe(true);
    expect(isCredentialTypeId("account")).toBe(false);
  });

  it("is the type id of the credential item, so the registry gates it", () => {
    const credential = createCredential(apiKey("c1"), "Key", null, T0);
    expect(itemTypeId(credential)).toBe("api-key");
    expect(itemTypeId(createCredential(password("c2"), "P", null, T0))).toBe(
      "password",
    );
  });
});

describe("listedItems", () => {
  it("does not draw a bound password beside its account", () => {
    const items = split();
    expect(items.some((item) => item.kind === "credential")).toBe(true);
    expect(ids(listedItems(items))).toEqual(["a"]);
  });

  it("keeps an unbound password and a method removed into the trash", () => {
    const spare = createCredential(password("own"), "Spare", null, T0);
    expect(ids(listedItems([...removeKey(), spare]))).toEqual([
      "a",
      "a:k",
      "own",
    ]);
  });
});

describe("splitAccount and resolveAccounts", () => {
  it("keeps methods as credentials bound to the account, in order", () => {
    const methods = [password(), apiKey("a:k"), token("a:t")];
    const items = split(methods);
    const raw = byId(items, "a");
    expect(raw?.kind === "account" && raw.methods).toEqual([]);
    expect(ids(boundCredentials(items, "a"))).toEqual(["a:p", "a:k", "a:t"]);
    expect(methodsOf(items)).toEqual(["a:p", "a:k", "a:t"]);
    expect(
      items.filter((item) => item.kind === "credential").map((c) => c.name),
    ).toEqual(["Billing · Password", "Billing · API key", "Billing · Token"]);
  });

  it("numbers the credentials of a type an account holds several of", () => {
    const first = apiKey("a:1", "X-A");
    const second = apiKey("a:2", "X-B");
    const methods = [first, second];
    expect(boundCredentialName("Billing", first, methods)).toBe(
      "Billing · API key 1",
    );
    expect(boundCredentialName("Billing", second, methods)).toBe(
      "Billing · API key 2",
    );
    expect(boundCredentialName("", first, [first])).toBe("API key");
  });

  it("puts a removed method in the trash, restorable, and leaves the others", () => {
    const next = removeKey();
    const gone = byId(next, "a:k");
    expect(gone).toMatchObject({ deletedAt: T2, accountId: "a" });
    expect(methodsOf(next)).toEqual(["a:p"]);
  });

  const edit = (items: VaultItem[], changes: Partial<AccountItem>) =>
    splitAccount(items, billing(changes), T2);

  it("removing the last method leaves an account with none", () => {
    const next = edit(split(), { methods: [] });
    expect(methodsOf(next)).toEqual([]);
    expect(byId(next, "a:p")?.deletedAt).toBe(T2);
  });

  it("does not touch a credential whose method did not change", () => {
    const methods = [password()];
    const first = split(methods);
    const again = edit(first, { methods });
    expect(byId(again, "a:p")).toBe(byId(first, "a:p"));
  });

  it("follows the account's name and folder", () => {
    const next = edit(split(), { name: "Renamed", folderId: "f" });
    expect(byId(next, "a:p")).toMatchObject({
      name: "Renamed · Password",
      folderId: "f",
      updatedAt: T2,
    });
  });

  it("carries a trashed account's state to its credentials", () => {
    const next = edit(split(), { deletedAt: T2 });
    expect(byId(next, "a:p")?.deletedAt).toBe(T2);
  });

  it("memoizes a resolved list and never mutates its input", () => {
    const items = split();
    const frozen = JSON.stringify(items);
    expect(resolveAccounts(items)).toBe(resolveAccounts(items));
    expect(JSON.stringify(items)).toBe(frozen);
  });

  it("reads an account whose credential was trashed as without it", () => {
    const items = split([password(), token("a:t")]).map((item) =>
      item.id === "a:t" ? { ...item, deletedAt: T2 } : item,
    );
    expect(methodsOf(items)).toEqual(["a:p"]);
  });
});

describe("extractEmbeddedMethods", () => {
  const embedded = (updatedAt: string, ...methods: LoginMethod[]) => ({
    ...account("a", "Billing", updatedAt),
    methods,
  });

  it("moves every method of an account into a credential with its id and times", () => {
    const source = embedded(T1, password("a:password"), apiKey("a:key"));
    const out = extractEmbeddedMethods([source]);
    expect(ids(out)).toEqual(["a", "a:password", "a:key"]);
    expect(out[0]?.kind === "account" && out[0].methods).toEqual([]);
    expect(out[1]).toMatchObject({
      kind: "credential",
      accountId: "a",
      order: 0,
      createdAt: T0,
      updatedAt: T1,
    });
  });

  it("is idempotent, and is the same on every device", () => {
    const source = embedded(T1, password("a:password"), token("a:t"));
    const once = extractEmbeddedMethods([source]);
    expect(extractEmbeddedMethods(once)).toEqual(once);
    expect(extractEmbeddedMethods([structuredClone(source)])).toEqual(once);
  });

  const single = (secret: string) => password("a:password", secret);
  const standalone = (secret: string) =>
    createCredential(single(secret), "x", "a", T0);
  for (const [title, setup] of [
    [
      "keeps a credential that changed after the account did",
      () => [
        embedded(T0, single("old")),
        { ...standalone("new"), updatedAt: T2 },
      ],
    ],
    [
      "takes an embedded method over an older credential",
      () => [standalone("old"), embedded(T2, single("new"))],
    ],
  ] as const) {
    it(title, () => {
      const kept = byId(extractEmbeddedMethods(setup()), "a:password");
      expect(kept?.kind === "credential" && kept.method).toMatchObject({
        secret: "new",
      });
    });
  }

  it("leaves a list with nothing embedded as it is", () => {
    const items = [account("a"), createCredential(password("p"), "P", null)];
    expect(extractEmbeddedMethods(items)).toEqual(items);
  });
});
