import {
  type PasswordMethod,
  createItem,
  manualPassword,
  methodsOfType,
} from "@opensesame/vault-core";
import { describe, expect, it } from "vitest";
import {
  collapseAccountPasswordMethods,
  mergeRetiredPasswords,
  primaryPasswordMethod,
  readableAccountPassword,
  replaceAccountPasswordMethod,
  retainAccountPasswords,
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

  it("keeps unreadable methods when replacing the live password", () => {
    const account = createItem("account", "Site");
    if (account.kind !== "account") throw new Error("fixture");
    const peppered = {
      ...manualPassword(
        `${account.id}:password:pepper`,
        "hidden",
        account.createdAt,
      ),
      pepper: true as const,
    };
    const sealed = {
      ...manualPassword(
        `${account.id}:password:sealed`,
        "",
        account.createdAt,
      ),
      sealed: {
        v: 2 as const,
        kdf: {
          alg: "PBKDF2-SHA256" as const,
          saltB64: "AA==",
          iterations: 1,
        },
        seal: { ivB64: "AA==", ctB64: "AA==" },
      },
    };
    const legacy = {
      ...manualPassword(
        `${account.id}:password:legacy`,
        "",
        account.createdAt,
      ),
      generator: { id: "sphinx" } as PasswordMethod["generator"],
    };
    const readable = manualPassword(
      `${account.id}:password:old`,
      "old",
      account.createdAt,
    );
    account.methods = [peppered, sealed, legacy, readable];
    const next = manualPassword(
      `${account.id}:password`,
      "new",
      account.createdAt,
    );
    const replaced = replaceAccountPasswordMethod(account, next);
    expect(methodsOfType(replaced, "password").map((method) => method.id)).toEqual(
      [peppered.id, sealed.id, legacy.id, next.id],
    );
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

  it("keeps an extra password that cannot be read", () => {
    const account = createItem("account", "Site");
    if (account.kind !== "account") throw new Error("fixture");
    const keep = manualPassword(
      `${account.id}:password`,
      "one",
      account.createdAt,
    );
    const peppered = {
      ...manualPassword(
        `${account.id}:password:pepper`,
        "hidden",
        account.createdAt,
      ),
      pepper: true as const,
    };
    const absent = manualPassword(
      `${account.id}:password:absent`,
      "",
      account.createdAt,
    );
    const sealed = {
      ...manualPassword(`${account.id}:password:sealed`, "", account.createdAt),
      sealed: {
        v: 2 as const,
        kdf: {
          alg: "PBKDF2-SHA256" as const,
          saltB64: "AA==",
          iterations: 1,
        },
        seal: { ivB64: "AA==", ctB64: "AA==" },
      },
    };
    account.methods = [keep, peppered, absent, sealed];
    const { account: collapsed, retired } =
      collapseAccountPasswordMethods(account);
    expect(
      methodsOfType(collapsed, "password").map((method) => method.id),
    ).toEqual([keep.id, peppered.id, absent.id, sealed.id]);
    expect(retired).toEqual([]);
  });

  it("retires a readable password the draft dropped and restores an unreadable one", () => {
    const existing = createItem("account", "Site");
    if (existing.kind !== "account") throw new Error("fixture");
    const primary = manualPassword(
      `${existing.id}:password`,
      "live",
      existing.createdAt,
    );
    const readable = manualPassword(
      `${existing.id}:password:old`,
      "retired-secret",
      existing.createdAt,
    );
    const unreadable = {
      ...manualPassword(
        `${existing.id}:password:pepper`,
        "hidden",
        existing.createdAt,
      ),
      pepper: true as const,
    };
    existing.methods = [primary, readable, unreadable];
    const draft = replaceAccountPasswordMethod(
      existing,
      manualPassword(`${existing.id}:password`, "new", existing.createdAt),
    );
    const { account, retired } = retainAccountPasswords(draft, existing);
    expect(retired).toEqual([
      { methodId: primary.id, password: "live" },
      { methodId: readable.id, password: "retired-secret" },
    ]);
    const ids = methodsOfType(account, "password").map((method) => method.id);
    expect(ids).toContain(unreadable.id);
    expect(ids).not.toContain(readable.id);
    expect(primaryPasswordMethod(account)?.secret).toBe("new");
  });

  it("keeps a readable extra when the canonical password cannot be read", () => {
    const account = createItem("account", "Site");
    if (account.kind !== "account") throw new Error("fixture");
    const peppered = {
      ...manualPassword(`${account.id}:password`, "hidden", account.createdAt),
      pepper: true as const,
    };
    const usable = manualPassword(
      `${account.id}:password:extra`,
      "usable",
      account.createdAt,
    );
    account.methods = [peppered, usable];
    const once = collapseAccountPasswordMethods(account);
    expect(once.retired).toEqual([]);
    expect(readableAccountPassword(primaryPasswordMethod(once.account)!)).toBe(
      "usable",
    );
    const twice = collapseAccountPasswordMethods(once.account);
    expect(twice.retired).toEqual([]);
    expect(
      methodsOfType(twice.account, "password").map((method) => method.id),
    ).toEqual(
      methodsOfType(once.account, "password").map((method) => method.id),
    );
    expect(readableAccountPassword(primaryPasswordMethod(twice.account)!)).toBe(
      "usable",
    );

    const sealedAccount = createItem("account", "Sealed");
    if (sealedAccount.kind !== "account") throw new Error("fixture");
    const sealed = {
      ...manualPassword(
        `${sealedAccount.id}:password`,
        "",
        sealedAccount.createdAt,
      ),
      sealed: {
        v: 2 as const,
        kdf: {
          alg: "PBKDF2-SHA256" as const,
          saltB64: "AA==",
          iterations: 1,
        },
        seal: { ivB64: "AA==", ctB64: "AA==" },
      },
    };
    const sealedUsable = manualPassword(
      `${sealedAccount.id}:password:extra`,
      "usable",
      sealedAccount.createdAt,
    );
    sealedAccount.methods = [sealed, sealedUsable];
    const sealedCollapsed = collapseAccountPasswordMethods(sealedAccount);
    expect(sealedCollapsed.retired).toEqual([]);
    expect(
      readableAccountPassword(primaryPasswordMethod(sealedCollapsed.account)!),
    ).toBe("usable");

    const emptyAccount = createItem("account", "Empty");
    if (emptyAccount.kind !== "account") throw new Error("fixture");
    const absent = manualPassword(
      `${emptyAccount.id}:password`,
      "",
      emptyAccount.createdAt,
    );
    const emptyUsable = manualPassword(
      `${emptyAccount.id}:password:extra`,
      "usable",
      emptyAccount.createdAt,
    );
    emptyAccount.methods = [absent, emptyUsable];
    const emptyCollapsed = collapseAccountPasswordMethods(emptyAccount);
    expect(emptyCollapsed.retired).toEqual([]);
    expect(
      readableAccountPassword(primaryPasswordMethod(emptyCollapsed.account)!),
    ).toBe("usable");
  });

  it("retains a new readable password beside a peppered canonical", () => {
    const existing = createItem("account", "Site");
    if (existing.kind !== "account") throw new Error("fixture");
    const peppered = {
      ...manualPassword(`${existing.id}:password`, "hidden", existing.createdAt),
      pepper: true as const,
    };
    existing.methods = [peppered];
    const next = {
      ...existing,
      methods: [
        manualPassword(
          `${existing.id}:password:new`,
          "usable",
          existing.createdAt,
        ),
      ],
    };
    const retained = retainAccountPasswords(next, existing);
    const again = collapseAccountPasswordMethods(retained.account);
    expect(again.retired).toEqual([]);
    expect(readableAccountPassword(primaryPasswordMethod(again.account)!)).toBe(
      "usable",
    );
    expect(
      methodsOfType(again.account, "password").map((method) => method.id),
    ).toEqual(
      expect.arrayContaining([peppered.id, `${existing.id}:password:new`]),
    );
  });

  it("merges carried retirements without archiving a password that is still live", () => {
    const account = createItem("account", "Site");
    if (account.kind !== "account") throw new Error("fixture");
    const live = manualPassword(
      `${account.id}:password`,
      "live",
      account.createdAt,
    );
    account.methods = [live];
    expect(
      mergeRetiredPasswords(
        account,
        [
          { methodId: live.id, password: "live" },
          { methodId: live.id, password: "previous" },
        ],
        [
          { methodId: "extra", password: "gone" },
          { methodId: "extra", password: "gone-again" },
          { methodId: "blank", password: "" },
        ],
      ),
    ).toEqual([
      { methodId: live.id, password: "previous" },
      { methodId: "extra", password: "gone" },
      { methodId: "extra", password: "gone-again" },
    ]);
  });

  it("archives a vault password that differs from the one collapse already retired", () => {
    const existing = createItem("account", "Site");
    if (existing.kind !== "account") throw new Error("fixture");
    const kept = manualPassword(
      `${existing.id}:password`,
      "live",
      existing.createdAt,
    );
    const vaultCopy = manualPassword(
      `${existing.id}:password:extra`,
      "vault-secret",
      existing.createdAt,
    );
    existing.methods = [kept, vaultCopy];
    const next = {
      ...existing,
      methods: [
        manualPassword(
          `${existing.id}:password`,
          "live",
          existing.createdAt,
        ),
        manualPassword(
          `${existing.id}:password:extra`,
          "draft-secret",
          existing.createdAt,
        ),
      ],
    };
    const retained = retainAccountPasswords(next, existing);
    expect(retained.retired).toEqual(
      expect.arrayContaining([
        { methodId: vaultCopy.id, password: "draft-secret" },
        { methodId: vaultCopy.id, password: "vault-secret" },
      ]),
    );
  });
});
