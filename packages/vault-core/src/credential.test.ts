import { describe, expect, it } from "vitest";
import {
  type AccountItem,
  type LoginMethod,
  manualPassword,
  newPasswordMethod,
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
  unboundCredentials,
} from "./credential.js";
import { bindCredential, unbindCredential } from "./credential-bind.js";
import {
  credentialField,
  credentialSearchText,
  credentialSubtitle,
} from "./credential-read.js";
import { extractEmbeddedMethods, splitAccount } from "./credential-split.js";
import { itemTypeId, readItemField } from "./item-types.js";
import { type VaultItem, createItem, itemSubtitle } from "./model.js";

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
const split = (changes?: Partial<AccountItem>, items: VaultItem[] = []) =>
  splitAccount(items, billing(changes), T1);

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
  const items = split({ methods: [password(), apiKey("a:k")] });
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
    const listed = listedItems([...removeKey(), spare]);
    expect(ids(listed)).toEqual(["a", "a:k", "own"]);
  });
});

describe("splitAccount and resolveAccounts", () => {
  it("keeps methods as credentials bound to the account, in order", () => {
    const methods = [password(), apiKey("a:k"), token("a:t")];
    const items = split({ methods });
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
    const nameOf = (method: LoginMethod) =>
      boundCredentialName("Billing", method, methods);
    expect(nameOf(first)).toBe("Billing · API key 1");
    expect(nameOf(second)).toBe("Billing · API key 2");
    expect(boundCredentialName("", first, [first])).toBe("API key");
  });

  it("puts a removed method in the trash, restorable, and leaves the others", () => {
    const next = removeKey();
    expect(byId(next, "a:k")).toMatchObject({ deletedAt: T2, accountId: "a" });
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
    const first = split({ methods });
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
    const items = split({ methods: [password(), token("a:t")] }).map((item) =>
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
  it.each([
    ["keeps a credential that changed after the account did", true],
    ["takes an embedded method over an older credential", false],
  ] as const)("%s", (_, newerCredential) => {
    const items = newerCredential
      ? [embedded(T0, single("old")), { ...standalone("new"), updatedAt: T2 }]
      : [standalone("old"), embedded(T2, single("new"))];
    const kept = byId(extractEmbeddedMethods(items), "a:password");
    expect(kept?.kind === "credential" && kept.method).toMatchObject({
      secret: "new",
    });
  });

  it("leaves a list with nothing embedded as it is", () => {
    const items = [account("a"), createCredential(password("p"), "P", null)];
    expect(extractEmbeddedMethods(items)).toEqual(items);
  });
});

describe("binding", () => {
  const unbound = createCredential(password("p1"), "My password", null, T0);

  it("binds a credential kept on its own as the account's last method", () => {
    const items = split({ methods: [apiKey("a:k")] }, [unbound]);
    const outcome = bindCredential(items, "p1", "a", T2);
    if (!outcome.ok) throw new Error("refused");
    expect(methodsOf(outcome.items)).toEqual(["a:k", "p1"]);
    expect(byId(outcome.items, "p1")?.name).toBe("Billing · Password");
  });

  it("refuses a missing credential, a missing or trashed account, a trashed credential", () => {
    const base = [unbound, account("a")];
    const trashedAccount = [unbound, { ...account("a"), deletedAt: T1 }];
    const trashedPassword = [{ ...unbound, deletedAt: T1 }, account("a")];
    for (const [items, credentialId, accountId, time, refusal] of [
      [base, "nope", "a", T1, "missing-credential"],
      [base, "p1", "nope", T1, "missing-account"],
      [trashedAccount, "p1", "a", T2, "missing-account"],
      [trashedPassword, "p1", "a", T2, "trashed"],
    ] as const) {
      expect(bindCredential(items, credentialId, accountId, time)).toEqual({
        ok: false,
        refusal,
      });
    }
  });

  it("refuses a password an earlier pepper sealed: it opens only on its own account", () => {
    const legacy: LoginMethod = {
      ...newPasswordMethod("x", T0),
      id: "p2",
      secret: "",
      sealed: {
        v: 2,
        kdf: { alg: "PBKDF2-SHA256", saltB64: "AA==", iterations: 1 },
        seal: { ivB64: "AA==", ctB64: "AA==" },
      },
    };
    const sealed = createCredential(legacy, "Old", "a", T0);
    expect(bindCredential([sealed, account("b")], "p2", "b", T1)).toEqual({
      ok: false,
      refusal: "legacy-seal",
    });
  });

  it("unbinds without losing a value, a name or a folder", () => {
    const items = split({ folderId: "f" });
    const next = unbindCredential(items, "a:p", T2);
    const freed = byId(next, "a:p");
    expect(freed).toMatchObject({
      accountId: null,
      name: "Billing · Password",
      folderId: "f",
      method: { secret: "pw" },
    });
    expect(methodsOf(next)).toEqual([]);
    expect(ids(unboundCredentials(next))).toEqual(["a:p"]);
  });

  it("unbinding one that is not bound is no change", () => {
    expect(unbindCredential([unbound], "p1", T2)).toEqual([unbound]);
  });

  it("calls a credential of a trashed or purged account unbound, rewriting nothing", () => {
    const items = split();
    expect(unboundCredentials(items)).toEqual([]);
    const trashed = items.map((item) =>
      item.id === "a" ? { ...item, deletedAt: T2 } : item,
    );
    expect(ids(unboundCredentials(trashed))).toEqual(["a:p"]);
    const purged = items.filter((item) => item.id !== "a");
    expect(ids(unboundCredentials(purged))).toEqual(["a:p"]);
    expect(byId(purged, "a:p")).toMatchObject({
      accountId: "a",
    });
  });
});

describe("what a credential shows", () => {
  const keyItem = (value: string, owner: string | null = null, id = "k") =>
    createCredential(apiKey(id, "X-Api-Key", value), "K", owner, T0);

  it("names its type and detail in the list, and never a value", () => {
    const key = keyItem("SECRET-VALUE", "a");
    expect(itemSubtitle(key)).toBe("API key · X-Api-Key");
    expect(credentialSubtitle(key)).not.toContain("SECRET-VALUE");
    expect(credentialSearchText(key).join(" ")).not.toContain("SECRET-VALUE");
    const free = createCredential(token("t"), "T", null, T0);
    expect(credentialSubtitle(free)).toBe(
      "Token · until 2027-01-31 · not bound",
    );
  });

  it("reads the fields its type declares", () => {
    const key = keyItem("VALUE");
    expect(credentialField(key, "apiKey")).toBe("VALUE");
    expect(credentialField(key, "header")).toBe("X-Api-Key");
    expect(credentialField(key, "other")).toBeUndefined();
    const empty = keyItem("", null, "k2");
    expect(credentialField(empty, "apiKey")).toBeUndefined();
    const pw = createCredential(newPasswordMethod("p", T0), "P", null, T0);
    const field = {
      id: "password",
      type: "concealed",
      label: "Password",
    } as const;
    expect(readItemField(pw, field)).toBeUndefined();
  });
});
