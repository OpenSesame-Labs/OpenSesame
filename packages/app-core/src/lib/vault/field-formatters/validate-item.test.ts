import { itemTypeRegistry, newValues } from "@opensesame/vault-core";
import type {
  FieldValues,
  ItemTypeDefinition,
} from "@opensesame/vault-item-types";
import { describe, expect, it } from "vitest";
import { typedItemFormatIssues } from "./validate-item.js";

function definition(typeId: string): ItemTypeDefinition {
  const found = itemTypeRegistry().get(typeId);
  if (!found) throw new Error(`${typeId} is not installed`);
  return found;
}

function values(typeId: string, patch: FieldValues): FieldValues {
  return { ...newValues(definition(typeId)), ...patch };
}

describe("typedItemFormatIssues", () => {
  it("rejects an IBAN whose check digits do not match", () => {
    expect(
      typedItemFormatIssues(
        definition("bank-account"),
        values("bank-account", {
          bank: "West",
          iban: "GB82WEST12345698765433",
        }),
      ),
    ).toEqual({
      message: "The IBAN check digits don't match.",
      fieldId: "iban",
    });
  });

  it("rejects a routing number whose check digit does not match", () => {
    expect(
      typedItemFormatIssues(
        definition("bank-account"),
        values("bank-account", {
          bank: "West",
          routingNumber: "021000022",
        }),
      ),
    ).toEqual({
      message: "The routing number check digit doesn't match.",
      fieldId: "routingNumber",
    });
  });

  it("rejects a card number that fails Luhn", () => {
    expect(
      typedItemFormatIssues(
        definition("card"),
        values("card", { number: "4242424242424243" }),
      ),
    ).toEqual({
      message: "The card number doesn't match its check digit.",
      fieldId: "number",
    });
  });

  it("accepts valid, empty, and still-incomplete values", () => {
    expect(
      typedItemFormatIssues(
        definition("bank-account"),
        values("bank-account", {
          bank: "West",
          iban: "GB82 WEST 1234 5698 7654 32",
          routingNumber: "021000021",
        }),
      ),
    ).toBeNull();
    expect(
      typedItemFormatIssues(
        definition("card"),
        values("card", { number: "4242424242424242" }),
      ),
    ).toBeNull();
    expect(
      typedItemFormatIssues(
        definition("bank-account"),
        values("bank-account", {
          bank: "West",
          iban: "GB82",
          routingNumber: "",
        }),
      ),
    ).toBeNull();
    expect(
      typedItemFormatIssues(
        definition("card"),
        values("card", { number: "4242" }),
      ),
    ).toBeNull();
  });

  it("reports the routing number before a later IBAN failure", () => {
    const issue = typedItemFormatIssues(
      definition("bank-account"),
      values("bank-account", {
        routingNumber: "021000022",
        iban: "GB82WEST12345698765433",
      }),
    );
    expect(issue?.fieldId).toBe("routingNumber");
  });

  it("checks an address postal code against the country beside it", () => {
    expect(
      typedItemFormatIssues(
        definition("address"),
        values("address", {
          postal: { country: "CA", postalCode: "123456" },
        }),
      ),
    ).toEqual({
      message: "Enter a Canadian postal code.",
      fieldId: "postal.postalCode",
    });
    expect(
      typedItemFormatIssues(
        definition("address"),
        values("address", {
          postal: { country: "CA", postalCode: "K1A 0B1" },
        }),
      ),
    ).toBeNull();
  });

  it("checks a branch address postal code on a bank account", () => {
    expect(
      typedItemFormatIssues(
        definition("bank-account"),
        values("bank-account", {
          branchAddress: { country: "GB", postalCode: "94107" },
        }),
      ),
    ).toEqual({
      message: "Enter a UK postcode.",
      fieldId: "branchAddress.postalCode",
    });
  });

  it("checks each repeated telephone number", () => {
    expect(
      typedItemFormatIssues(
        definition("contact"),
        values("contact", { phones: ["0005551212", "4155551212"] }),
      ),
    ).toEqual({
      message: "That telephone number isn't valid.",
      fieldId: "phones.0",
    });
    expect(
      typedItemFormatIssues(
        definition("contact"),
        values("contact", { phones: ["4155551212"] }),
      ),
    ).toBeNull();
  });
});
