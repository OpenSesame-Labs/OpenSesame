import {
  DEFAULT_RULES,
  type PasswordMethod,
  createItem,
  manualPassword,
  methodsOfType,
} from "@opensesame/vault-core";
import { describe, expect, it } from "vitest";
import {
  collapseAccountPasswordMethods,
  primaryPasswordMethod,
  replaceAccountPasswordMethod,
} from "./account-single-password.js";

describe("account single password", () => {
  it("keeps the canonical password method when collapsing duplicates", () => {
    const account = createItem("account", "Site");
    if (account.kind !== "account") throw new Error("fixture");
    const first = manualPassword(
      `${account.id}:password`,
      "one",
      account.createdAt,
    );
    const second = manualPassword(
      `${account.id}:password:extra`,
      "two",
      account.createdAt,
    );
    account.methods = [first, second];
    const { account: collapsed, retired } =
      collapseAccountPasswordMethods(account);
    expect(methodsOfType(collapsed, "password")).toHaveLength(1);
    expect(primaryPasswordMethod(collapsed)?.secret).toBe("one");
    expect(retired).toEqual([{ methodId: second.id, password: "two" }]);
  });

  it("keeps sealed, Sphinx, peppered, and blank extras", () => {
    const account = createItem("account", "Site");
    if (account.kind !== "account") throw new Error("fixture");
    const live = manualPassword(
      `${account.id}:password`,
      "one",
      account.createdAt,
    );
    const sealed: PasswordMethod = {
      ...manualPassword(`${account.id}:sealed`, "", account.createdAt),
      pepper: true,
      sealed: {
        v: 2,
        kdf: { alg: "PBKDF2-SHA256", saltB64: "AA", iterations: 1 },
        seal: { ivB64: "AA", ctB64: "AA" },
      },
    };
    const sphinx: PasswordMethod = {
      id: `${account.id}:sphinx`,
      type: "password",
      generator: {
        id: "sphinx",
        rules: { ...DEFAULT_RULES },
        realm: "bank.example",
        counter: 0,
        oprfKeyB64: "AAAA",
      },
      pepper: true,
      secret: "",
      changedAt: account.createdAt,
    };
    const blank = manualPassword(`${account.id}:blank`, "", account.createdAt);
    const peppered: PasswordMethod = {
      ...manualPassword(
        `${account.id}:pepper`,
        "abcdefghij",
        account.createdAt,
      ),
      pepper: true,
      pepperAt: "3",
    };
    const plain = manualPassword(
      `${account.id}:plain`,
      "two",
      account.createdAt,
    );
    account.methods = [sealed, sphinx, blank, peppered, plain, live];
    const { account: collapsed, retired } =
      collapseAccountPasswordMethods(account);
    expect(
      methodsOfType(collapsed, "password").map((method) => method.id),
    ).toEqual([sealed.id, sphinx.id, blank.id, peppered.id, live.id]);
    expect(retired).toEqual([{ methodId: plain.id, password: "two" }]);
  });

  it("replaces instead of appending a password method", () => {
    const account = createItem("account", "Site");
    if (account.kind !== "account") throw new Error("fixture");
    const next = manualPassword(
      `${account.id}:password`,
      "new",
      account.createdAt,
    );
    account.methods.push(
      manualPassword(`${account.id}:password:old`, "old", account.createdAt),
    );
    const replaced = replaceAccountPasswordMethod(account, next);
    expect(methodsOfType(replaced, "password")).toEqual([next]);
  });

  it("keeps sealed, Sphinx, pepper, and blank methods when replacing", () => {
    const account = createItem("account", "Site");
    if (account.kind !== "account") throw new Error("fixture");
    const sealed: PasswordMethod = {
      ...manualPassword(`${account.id}:sealed`, "", account.createdAt),
      pepper: true,
      sealed: {
        v: 2,
        kdf: { alg: "PBKDF2-SHA256", saltB64: "AA", iterations: 1 },
        seal: { ivB64: "AA", ctB64: "AA" },
      },
    };
    const sphinx: PasswordMethod = {
      id: `${account.id}:sphinx`,
      type: "password",
      generator: {
        id: "sphinx",
        rules: { ...DEFAULT_RULES },
        realm: "bank.example",
        counter: 0,
        oprfKeyB64: "AAAA",
      },
      pepper: true,
      secret: "",
      changedAt: account.createdAt,
    };
    const blank = manualPassword(`${account.id}:blank`, "", account.createdAt);
    const peppered: PasswordMethod = {
      ...manualPassword(
        `${account.id}:pepper`,
        "abcdefghij",
        account.createdAt,
      ),
      pepper: true,
      pepperAt: "3",
    };
    const plain = manualPassword(
      `${account.id}:plain`,
      "two",
      account.createdAt,
    );
    const next = manualPassword(
      `${account.id}:password`,
      "new",
      account.createdAt,
    );
    account.methods = [sealed, sphinx, blank, peppered, plain];
    const replaced = replaceAccountPasswordMethod(account, next);
    expect(
      methodsOfType(replaced, "password").map((method) => method.id),
    ).toEqual([sealed.id, sphinx.id, blank.id, peppered.id, next.id]);
  });

  it("keeps plaintext when the canonical slot is missing and earlier methods are sealed or blank", () => {
    const account = createItem("account", "Site");
    if (account.kind !== "account") throw new Error("fixture");
    const sealed: PasswordMethod = {
      ...manualPassword(`${account.id}:sealed`, "", account.createdAt),
      pepper: true,
      sealed: {
        v: 2,
        kdf: { alg: "PBKDF2-SHA256", saltB64: "AA", iterations: 1 },
        seal: { ivB64: "AA", ctB64: "AA" },
      },
    };
    const sphinx: PasswordMethod = {
      id: `${account.id}:sphinx`,
      type: "password",
      generator: {
        id: "sphinx",
        rules: { ...DEFAULT_RULES },
        realm: "bank.example",
        counter: 0,
        oprfKeyB64: "AAAA",
      },
      pepper: true,
      secret: "",
      changedAt: account.createdAt,
    };
    const blank = manualPassword(`${account.id}:blank`, "", account.createdAt);
    const peppered: PasswordMethod = {
      ...manualPassword(
        `${account.id}:pepper`,
        "abcdefghij",
        account.createdAt,
      ),
      pepper: true,
      pepperAt: "3",
    };
    const plain = manualPassword(
      `${account.id}:password:legacy`,
      "two",
      account.createdAt,
    );
    account.methods = [sealed, sphinx, blank, peppered, plain];
    expect(primaryPasswordMethod(account)?.id).toBe(plain.id);
    const { account: collapsed, retired } =
      collapseAccountPasswordMethods(account);
    expect(
      methodsOfType(collapsed, "password").map((method) => method.id),
    ).toEqual([sealed.id, sphinx.id, blank.id, peppered.id, plain.id]);
    expect(retired).toEqual([]);
    expect(primaryPasswordMethod(collapsed)?.secret).toBe("two");
    const next = manualPassword(
      `${account.id}:password:next`,
      "three",
      account.createdAt,
    );
    const replaced = replaceAccountPasswordMethod(collapsed, next);
    const { account: again, retired: retiredAgain } =
      collapseAccountPasswordMethods(replaced);
    expect(primaryPasswordMethod(again)?.id).toBe(next.id);
    expect(primaryPasswordMethod(again)?.secret).toBe("three");
    expect(retiredAgain).toEqual([]);
    expect(methodsOfType(again, "password").map((method) => method.id)).toEqual(
      [sealed.id, sphinx.id, blank.id, peppered.id, next.id],
    );
  });
});
