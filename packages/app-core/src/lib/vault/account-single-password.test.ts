import {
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
});
