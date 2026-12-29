import {
  createCredential,
  createItem,
  newLoginMethod,
} from "@opensesame/vault-core";
import { describe, expect, it } from "vitest";
import { itemFieldError } from "./editor-guidance.js";

describe("item field checks", () => {
  it("rejects invalid facts without requiring optional data", () => {
    const card = createItem("card");
    expect(itemFieldError(card)).toBeNull();
    expect(itemFieldError({ ...card, number: "123" })).toMatch(/card number/);
    expect(
      itemFieldError({ ...createItem("secret"), value: "x".repeat(4097) }),
    ).toMatch(/limit/);
    expect(
      itemFieldError({ ...createItem("note"), notes: "x".repeat(50001) }),
    ).toMatch(/limit/);
    expect(itemFieldError({ ...card, expMonth: "13" })).toMatch(/month/);
    expect(itemFieldError({ ...card, expYear: "2" })).toMatch(/year/);
    expect(itemFieldError({ ...card, code: "1" })).toMatch(/security code/);
    expect(
      itemFieldError({ ...createItem("passkey"), rpId: "*.test" }),
    ).toMatch(/domain/);
    expect(
      itemFieldError({ ...createItem("certificate"), ttlHours: "-1" }),
    ).toMatch(/hours/);
  });
  it("accepts imported card separators without rewriting the stored number", () => {
    const card = createItem("card");
    const number = "4111 1111-1111 1111";
    const imported = { ...card, number };
    expect(itemFieldError(imported)).toBeNull();
    expect(imported.number).toBe(number);
    for (const invalid of [number + "x", number + "1234"]) {
      expect(itemFieldError({ ...card, number: invalid })).toMatch(
        /card number/,
      );
    }
  });
  it("requires the relying party declared by the passkey definition", () => {
    const key = createItem("passkey");
    expect(itemFieldError(key)).toMatch(/relying party/);
    expect(itemFieldError({ ...key, rpId: "example.test" })).toBeNull();
  });
  it("checks the written calendar day before applying a token's offset", () => {
    const method = newLoginMethod("token", "test");
    if (method.type !== "token") throw new Error("missing token");
    const error = (expiresAt: string) =>
      itemFieldError(createCredential({ ...method, expiresAt }, "test"));
    expect(error("2030-02-31")).toMatch(/expiry/);
    expect(error("2027-02-29T12:00:00Z")).toMatch(/expiry/);
    expect(error("2028-02-29T23:30:00-08:00")).toBeNull();
    expect(error("")).toBeNull();
  });
  it("checks standalone and embedded methods identically", () => {
    for (const type of [
      "authenticator",
      "api-key",
      "token",
      "oauth",
    ] as const) {
      const method = newLoginMethod(type, "test");
      const invalid = {
        ...method,
        secret: "!",
        header: "bad header",
        expiresAt: "invalid",
        tokenUrl: "file:///tmp",
      };
      const account = { ...createItem("account"), methods: [invalid] };
      const error = itemFieldError(account);
      expect(error).toBeTruthy();
      expect(itemFieldError(createCredential(invalid, "test"))).toBe(error);
    }
  });
});
