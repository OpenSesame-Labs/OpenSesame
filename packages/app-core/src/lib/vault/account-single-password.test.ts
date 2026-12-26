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

  it("keeps a readable password when the canonical slot is blank", () => {
    const account = createItem("account", "Site");
    if (account.kind !== "account") throw new Error("fixture");
    const canonical = manualPassword(
      `${account.id}:password`,
      "",
      account.createdAt,
    );
    const plain = manualPassword(
      `${account.id}:password:legacy`,
      "real",
      account.createdAt,
    );
    account.methods = [canonical, plain];
    expect(primaryPasswordMethod(account)?.id).toBe(plain.id);
    const { account: collapsed, retired } =
      collapseAccountPasswordMethods(account);
    expect(retired).toEqual([]);
    expect(
      methodsOfType(collapsed, "password").map((method) => method.id),
    ).toEqual([canonical.id, plain.id]);
    expect(primaryPasswordMethod(collapsed)?.secret).toBe("real");
    // The editor writes the readable row. Replacing the blank canonical
    // instead would drop "real" with no retired record.
    const edited = manualPassword(plain.id, "updated", account.createdAt);
    const replaced = replaceAccountPasswordMethod(collapsed, edited);
    expect(
      methodsOfType(replaced, "password").map((method) => method.id),
    ).toEqual([canonical.id, edited.id]);
    expect(primaryPasswordMethod(replaced)?.secret).toBe("updated");
  });

  it("keeps a readable password when the canonical slot is blank with pepper on", () => {
    const account = createItem("account", "Site");
    if (account.kind !== "account") throw new Error("fixture");
    const canonical: PasswordMethod = {
      ...manualPassword(`${account.id}:password`, "", account.createdAt),
      pepper: true,
    };
    const plain = manualPassword(
      `${account.id}:password:legacy`,
      "real",
      account.createdAt,
    );
    account.methods = [canonical, plain];
    expect(primaryPasswordMethod(account)?.id).toBe(plain.id);
    const { retired } = collapseAccountPasswordMethods(account);
    expect(retired).toEqual([]);
  });

  it("keeps a sealed, Sphinx, or pepper canonical slot over a readable extra", () => {
    const account = createItem("account", "Site");
    if (account.kind !== "account") throw new Error("fixture");
    const sealed: PasswordMethod = {
      ...manualPassword(`${account.id}:password`, "", account.createdAt),
      pepper: true,
      sealed: {
        v: 2,
        kdf: { alg: "PBKDF2-SHA256", saltB64: "AA", iterations: 1 },
        seal: { ivB64: "AA", ctB64: "AA" },
      },
    };
    const sphinx: PasswordMethod = {
      id: `${account.id}:password`,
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
    const peppered: PasswordMethod = {
      ...manualPassword(
        `${account.id}:password`,
        "abcdefghij",
        account.createdAt,
      ),
      pepper: true,
      pepperAt: "3",
    };
    const plain = () =>
      manualPassword(
        `${account.id}:password:legacy`,
        "real",
        account.createdAt,
      );
    for (const canonical of [sealed, sphinx, peppered]) {
      account.methods = [plain(), canonical];
      expect(primaryPasswordMethod(account)?.id).toBe(canonical.id);
      const { account: collapsed, retired } =
        collapseAccountPasswordMethods(account);
      expect(retired).toEqual([
        { methodId: `${account.id}:password:legacy`, password: "real" },
      ]);
      expect(primaryPasswordMethod(collapsed)?.id).toBe(canonical.id);
      const next = manualPassword(
        `${account.id}:password:next`,
        "typed",
        account.createdAt,
      );
      const replaced = replaceAccountPasswordMethod(collapsed, next);
      expect(
        methodsOfType(replaced, "password").map((method) => method.id),
      ).toEqual([canonical.id, next.id]);
    }
  });

  it("uses the first method when no password has plaintext", () => {
    const account = createItem("account", "Site");
    if (account.kind !== "account") throw new Error("fixture");
    const earlier = manualPassword(
      `${account.id}:password:earlier`,
      "",
      account.createdAt,
    );
    const canonical = manualPassword(
      `${account.id}:password`,
      "",
      account.createdAt,
    );
    account.methods = [earlier, canonical];
    expect(primaryPasswordMethod(account)?.id).toBe(earlier.id);
  });
});
