import * as items from "@opensesame/vault-core";
import { describe, expect, it } from "vitest";
import { plainAccount } from "./account.test-support.js";
import * as instruments from "./wallet-instruments.js";
import * as issuers from "./wallet-issuers.js";

describe("wallet instruments", () => {
  it("lists live cards and bank accounts only", () => {
    const card = items.createItem("card", "Visa");
    card.brand = "Visa";
    card.number = "4242";
    card.cardholder = "Ada";
    const type = items.itemTypeRegistry().get("bank-account");
    if (!type) throw new Error("Missing bank-account type");
    const values = { bank: "First National" };
    const bank = items.createTypedItem(type, values, "Checking");
    const login = plainAccount("Mail", "b", { username: "a" });
    expect(instruments.isPaymentInstrument(login)).toBe(false);
    const list = instruments.listPaymentInstruments([card, bank, login]);
    expect(list.map((item) => item.id)).toEqual([card.id, bank.id]);
    expect(instruments.paymentInstrumentDetail(card)).toBe("Visa · •••• 4242");
    expect(instruments.paymentInstrumentDetail(bank)).toBe("First National");
  });
});

describe("wallet issuers", () => {
  it("recognizes catalog wallet issuers only", () => {
    expect(issuers.isWalletIssuer("privacy")).toBe(true);
    expect(issuers.isWalletIssuer("stripe")).toBe(false);
    expect(issuers.isWalletIssuer("stripe-vault")).toBe(false);
  });

  it("offers temporary cards only when an issuer is connected", () => {
    function connections(...rows: [string, string?][]) {
      return rows.map(([providerId, status = "active"]) => ({
        providerId,
        status,
      }));
    }
    const available = issuers.temporaryCardsAvailable;
    const unrelated = connections(
      ["stripe"],
      ["stripe-vault"],
      ["privacy", "revoked"],
    );
    const inactive = connections(
      ["privacy", "pending"],
      ["lithic", "expired"],
      ["marqeta", "error"],
    );
    expect(available([])).toBe(false);
    expect(available(unrelated)).toBe(false);
    expect(available(inactive)).toBe(false);
    expect(available(connections(["marqeta"]))).toBe(true);
    const active = connections(["lithic"], ["privacy"]);
    const ids = issuers.connectedWalletIssuerIds(active);
    expect(ids).toEqual(["privacy", "lithic"]);
  });
});
