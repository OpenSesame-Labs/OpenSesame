import { createItem, manualPassword } from "@opensesame/vault-core";
import { describe, expect, it } from "vitest";
import { collapseAccountPasswordMethods } from "./account-single-password.js";
import {
  passwordPreviouslyUsed,
  resetPasswordHistoryForTest,
  retireAccountPasswords,
} from "./password-history.js";

describe("multi-password migration", () => {
  it("retires removed passwords without losing the value", async () => {
    resetPasswordHistoryForTest();
    const account = createItem("account", "Site");
    if (account.kind !== "account") throw new Error("fixture");
    const keep = manualPassword(
      `${account.id}:password`,
      "live",
      account.createdAt,
    );
    const extra = manualPassword(
      `${account.id}:x`,
      "retired-secret",
      account.createdAt,
    );
    account.methods = [keep, extra];
    const { account: collapsed, retired } =
      collapseAccountPasswordMethods(account);
    expect(collapsed.methods.filter((m) => m.type === "password")).toHaveLength(
      1,
    );
    await retireAccountPasswords("tomb-a", account.id, retired);
    expect(
      await passwordPreviouslyUsed(
        `tomb-a\u0000${account.id}`,
        "retired-secret",
      ),
    ).toBe(true);
    expect(
      await passwordPreviouslyUsed(`tomb-a\u0000${account.id}`, "live"),
    ).toBe(false);
  });
});
