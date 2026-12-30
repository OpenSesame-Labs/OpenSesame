import { accountTotp, methodsOfType } from "@opensesame/vault-core";
import { assert, describe, expect, it } from "vitest";
import { producedPassword } from "../../account.test-support.js";
import * as source from "./index.js";
import { defaultMergeOptions, planMerge } from "./merge.js";

// Both parsed CSV and hand-built drafts must preserve the methods in ADR 0172.
const seed = "JBSWY3DPEHPK3PXP";
const manual = { type: "password", generator: { id: "manual" }, pepper: false };
const empty = [{ ...manual, secret: "" }];
const mail = () => ({ ...source.draftAccount("Mail"), password: "hunter2" });
const merge = (...drafts: source.DraftItem[]) =>
  planMerge(drafts, [], [], defaultMergeOptions).items;

function account(...drafts: source.DraftItem[]) {
  const items = merge(...drafts);
  expect(items).toHaveLength(1);
  const item = items[0];
  assert(item?.kind === "account", "expected account");
  return item;
}

describe("planMerge item shapes", () => {
  it("carries an account's fields and uris into the vault item", () => {
    const fields = [
      { name: "Account number", value: "1234", hidden: false },
      { name: "PIN", value: "9876", hidden: true },
    ];
    const item = account({
      ...mail(),
      username: "ada",
      totp: seed,
      fields: structuredClone(fields),
      uris: [
        { uri: "https://mail.example.com", match: "host" },
        { uri: "https://backup.example.com", match: "exact" },
      ],
    });
    expect(item.fields).toMatchObject(fields);
    expect(item.fields[0]?.id).toBeTruthy();
    expect(item.uris.map((u) => u.match)).toEqual(["host", "exact"]);
    expect(accountTotp(item)).toBe(seed);
    expect(producedPassword(item)).toBe("hunter2");
  });

  it("lands an imported password as a manual, unpeppered method", () => {
    const changedAt = "2020-01-01T00:00:00.000Z";
    const item = account({ ...mail(), passwordChangedAt: changedAt });
    expect(item.methods).toEqual([
      { ...manual, id: `${item.id}:password`, secret: "hunter2", changedAt },
    ]);
  });

  it("lands a seed with no password as an authenticator method alone", () => {
    const item = account({ ...source.draftAccount("Seed only"), totp: seed });
    expect(item.methods).toEqual([
      { id: `${item.id}:authenticator`, type: "authenticator", secret: seed },
    ]);
  });

  it("gives an account with nothing in it one empty password method", () => {
    const item = account(source.draftAccount("Empty"));
    expect(item.methods).toMatchObject(empty);
  });

  it("lands every further method the export held, with its own id", () => {
    const draft = source.draftAccount("Service");
    draft.password = "pw-one";
    draft.totp = seed;
    draft.methods = [
      { type: "password", secret: "pw-two" },
      { type: "authenticator", secret: "KRSXG5CTMVRXEZLU" },
      { type: "api-key", key: "key-1", header: "X-Api-Key" },
    ];
    const item = account(draft);
    const passwords = methodsOfType(item, "password");
    expect(passwords.map((m) => m.secret)).toEqual(["pw-one", "pw-two"]);
    expect(methodsOfType(item, "authenticator")).toHaveLength(2);
    expect(methodsOfType(item, "api-key")).toMatchObject([
      { key: "key-1", header: "X-Api-Key" },
    ]);
    expect(new Set(item.methods.map((m) => m.id)).size).toBe(5);
  });

  it("lands a secret with an empty ceiling for the operator to fill", () => {
    const secret = source.draftSecret("Deploy webhook");
    secret.value = "whsec_123";
    const [landed, note] = merge(secret, source.draftNote("Recovery"));
    const unbound = { ceiling: [], grantees: [], connectionRef: "" };
    expect(landed).toMatchObject({
      kind: "secret",
      value: "whsec_123",
      ...unbound,
    });
    expect(note?.kind).toBe("note");
  });
});

describe("a CSV login lands as an account", () => {
  function csv(password = "", totp = "") {
    const header =
      "folder,favorite,type,name,notes,fields,reprompt,login_uri,login_username,login_password,login_totp";
    const text = `${header}\n,0,login,Mail,,,0,https://mail.example,ada,${password},${totp}`;
    const csvFile = { fileName: "bw.csv", headers: header.split(","), text };
    const result = source.parseImport({ ...csvFile, json: null, bytes: null });
    return account(...result.items);
  }

  const authenticator = { type: "authenticator", secret: seed };
  it.each([
    [
      "puts the password in a manual method and the seed in an authenticator",
      "hunter2",
      [manual, authenticator],
    ],
    [
      "keeps a seed with no password as an authenticator alone",
      "",
      [authenticator],
    ],
  ] as const)("%s", (_, password, methods) => {
    const item = csv(password, seed);
    expect(item.username).toBe("ada");
    expect(producedPassword(item)).toBe(password);
    expect(accountTotp(item)).toBe(seed);
    expect(item.methods).toMatchObject(methods);
  });

  it("gives a login with neither one empty password method", () => {
    expect(csv().methods).toMatchObject(empty);
  });
});
