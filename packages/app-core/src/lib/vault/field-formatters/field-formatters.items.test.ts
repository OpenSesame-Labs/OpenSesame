import { itemTypeRegistry, newValues } from "@opensesame/vault-core";
import type {
  FieldValues,
  ItemTypeDefinition,
} from "@opensesame/vault-item-types";
import { describe, expect, it } from "vitest";
import {
  type FieldFormatter,
  type FieldFormatterContext,
  applyFieldEdit,
  fieldFormatterFor,
  formatsLosslessly,
  typedItemFormatIssues,
} from "./index.js";

function definition(typeId: string): ItemTypeDefinition {
  const found = itemTypeRegistry().get(typeId);
  if (!found) throw new Error(`${typeId} is not installed`);
  return found;
}

function formatter(
  typeId: string,
  fieldId: string,
  partId?: string,
): FieldFormatter {
  const found = fieldFormatterFor(typeId, fieldId, partId);
  if (!found)
    throw new Error(`missing formatter ${typeId} ${fieldId} ${partId ?? ""}`);
  return found;
}

function edit(
  field: FieldFormatter,
  value: string,
  caret = value.length,
  context?: FieldFormatterContext,
) {
  return field.applyEdit(value, caret, caret, context);
}

function roundTrip(
  field: FieldFormatter,
  canonical: string,
  context?: FieldFormatterContext,
) {
  const shown = field.formatDisplay(canonical, context);
  expect(field.canonicalize(shown, context)).toBe(canonical);
  expect(field.canonicalize(field.formatDisplay(shown, context), context)).toBe(
    canonical,
  );
}

const addressUs: FieldFormatterContext = { values: { country: "US" } };
const addressCa: FieldFormatterContext = { values: { country: "CA" } };
const addressGb: FieldFormatterContext = { values: { country: "GB" } };
const addressNl: FieldFormatterContext = { values: { country: "NL" } };
describe("postal codes", () => {
  const postal = formatter("address", "postal", "postalCode");

  it("formats US, CA, UK, and NL codes and rejects a mismatch", () => {
    expect(postal.formatDisplay("94107", addressUs)).toBe("94107");
    expect(postal.formatDisplay("941071234", addressUs)).toBe("94107-1234");
    expect(postal.validate("94107", addressUs).ok).toBe(true);
    expect(postal.validate("9410", addressUs).ok).toBe(true);
    expect(edit(postal, "941071", 6, addressUs).value).toBe("94107-1");
    roundTrip(postal, "941071234", addressUs);

    expect(postal.formatDisplay("k1a0b1", addressCa)).toBe("K1A 0B1");
    expect(postal.validate("K1A 0B1", addressCa).ok).toBe(true);
    expect(postal.validate("123456", addressCa).ok).toBe(false);
    expect(edit(postal, "K1A", 3, addressCa)).toEqual({
      value: "K1A ",
      selectionStart: 4,
      selectionEnd: 4,
    });
    roundTrip(postal, "K1A0B1", addressCa);

    expect(postal.formatDisplay("sw1a1aa", addressGb)).toBe("SW1A 1AA");
    expect(postal.validate("SW1A 1AA", addressGb).ok).toBe(true);
    expect(postal.validate("SW1A0A", addressGb).ok).toBe(true);
    expect(postal.validate("EC1A1B", addressGb).ok).toBe(true);
    expect(postal.validate("AA9A9A", addressGb).ok).toBe(true);
    expect(postal.validate("AA999A", addressGb).ok).toBe(true);
    expect(postal.validate("A999A", addressGb).ok).toBe(true);
    expect(postal.validate("A99A", addressGb).ok).toBe(true);
    expect(postal.validate("A9AA", addressGb).ok).toBe(false);
    expect(postal.validate("94107", addressGb).ok).toBe(false);
    expect(postal.validate("ABCDEF", addressGb).ok).toBe(false);
    expect(postal.validate("123A", addressNl).ok).toBe(false);
    roundTrip(postal, "SW1A1AA", addressGb);

    expect(postal.formatDisplay("1012js", addressNl)).toBe("1012 JS");
    expect(postal.validate("1012 JS", addressNl).ok).toBe(true);
    expect(edit(postal, "1012", 4, addressNl).value).toBe("1012 ");
    roundTrip(postal, "1012JS", addressNl);
  });

  it("does not read a UK postcode as Canadian when the country is unset", () => {
    expect(postal.canonicalize("W1A 0AX")).toBe("W1A0AX");
    expect(postal.formatDisplay("W1A 0AX")).toBe("W1A 0AX");
    expect(postal.validate("W1A 0AX").ok).toBe(true);
    expect(postal.formatDisplay("W1A")).toBe("W1A");
    expect(postal.validate("W1A").ok).toBe(true);
    expect(postal.formatDisplay("K1A0B1")).toBe("K1A 0B1");
    expect(postal.validate("K1A0B1").ok).toBe(true);
    expect(postal.validate("W1A0AX", addressCa).ok).toBe(false);
  });
});

describe("member ids", () => {
  const member = formatter("health-insurance", "memberId");
  const group = formatter("membership", "groupNumber");

  it("uppercases a pasted member id", () => {
    expect(member.canonicalize(" ab-12 ")).toBe("AB-12");
    expect(edit(member, "AB-12", 3)).toEqual({
      value: "AB-12",
      selectionStart: 3,
      selectionEnd: 3,
    });
    expect(member.validate("AB-12").ok).toBe(true);
    expect(member.validate("AB").ok).toBe(true);
    roundTrip(member, "AB-12");
    expect(group.canonicalize("g-9")).toBe("G-9");
    expect(formatter("membership", "memberNumber").canonicalize("m100")).toBe(
      "M100",
    );
  });
});

describe("crypto addresses", () => {
  const address = formatter("crypto-wallet", "addresses");
  const lower = "0x52908400098527886e0f7030069857d2e4169ee7";

  it("shows the EIP-55 checksum and rejects a mixed-case miss", () => {
    const shown = address.formatDisplay(lower);
    expect(address.validate(lower).ok).toBe(true);
    expect(address.validate(shown).ok).toBe(true);
    expect(address.canonicalize(shown)).toBe(lower);
    roundTrip(address, lower);
    const index = shown.search(/[A-Fa-f]/u);
    expect(index).toBeGreaterThan(1);
    const letter = shown.charAt(index);
    const flippedLetter =
      letter === letter.toLowerCase()
        ? letter.toUpperCase()
        : letter.toLowerCase();
    const flipped = `${shown.slice(0, index)}${flippedLetter}${shown.slice(index + 1)}`;
    expect(address.validate(flipped).ok).toBe(false);
    // A pasted typo keeps its case, so the save check still sees it.
    const pasted = applyFieldEdit(
      address,
      flipped,
      flipped.length,
      flipped.length,
    );
    expect(pasted.canonical).toBe(flipped);
    expect(pasted.display).toBe(flipped);
    expect(
      typedItemFormatIssues(
        definition("crypto-wallet"),
        values("crypto-wallet", { addresses: [pasted.canonical] }),
      )?.message,
    ).toBe("The address checksum doesn't match.");
    expect(address.validate("0x5290").ok).toBe(true);
    expect(edit(address, "0x5290g").value).toBe("0x5290");
    const privateKey = `0x${"ab".repeat(32)}`;
    expect(privateKey.slice(2)).toHaveLength(64);
    expect(address.canonicalize(privateKey)).toBe(privateKey);
    expect(address.formatDisplay(privateKey)).toBe(privateKey);
    expect(address.validate(privateKey).ok).toBe(false);
    const bare = "ab".repeat(32);
    expect(address.canonicalize(bare)).toBe(bare);
    const bitcoin = "1BoatSLRHtKNngkdXEeobR76b53LETtpyT";
    expect(address.validate(bitcoin).ok).toBe(true);
    roundTrip(address, bitcoin);
    expect(formatter("crypto-wallet", "address").formatDisplay(lower)).toBe(
      shown,
    );
  });
});

describe("software licence keys", () => {
  it("leave a licence key as typed: vendors use any shape", () => {
    expect(fieldFormatterFor("software-license", "licenseKey")).toBeNull();
  });
});

describe("deleting across an inserted separator", () => {
  it("removes the digit before a group space on Backspace", () => {
    const card = formatter("card", "number");
    const shown = "4111 ";
    const backspace = applyFieldEdit(card, "4111", 4, 4, undefined, {
      previous: shown,
      direction: "backward",
    });
    expect(backspace.canonical).toBe("411");
    expect(backspace.display).toBe("411");
    expect(backspace.selectionStart).toBe(3);
    const forward = applyFieldEdit(card, "41115", 4, 4, undefined, {
      previous: "4111 5",
      direction: "forward",
    });
    expect(forward.canonical).toBe("4111");
  });
});

describe("values a formatter must not shorten", () => {
  it("keeps long account numbers, long national numbers, and what it would cut", () => {
    const account = formatter("bank-account", "accountNumber");
    const long = "123456789012345678";
    expect(account.canonicalize(long)).toBe(long);
    expect(account.canonicalize("ab12 cd34")).toBe("AB12CD34");
    const phone = formatter("contact", "phones");
    expect(phone.canonicalize("030123456789")).toBe("030123456789");
    expect(phone.formatDisplay("030123456789")).toBe("030123456789");
    const iban = formatter("bank-account", "iban");
    expect(formatsLosslessly(iban, "GB82 WEST 1234 5698 7654 32")).toBe(true);
    const cut = `GB82WEST12345698765432${"9".repeat(20)}`;
    expect(formatsLosslessly(iban, cut)).toBe(false);
  });
});

describe("no guessed or stale context rejects a value", () => {
  it("keeps symbols, and judges only by context that is set", () => {
    const licence = formatter("drivers-license", "licenseNumber");
    const us = { values: { issuingCountry: "US" } };
    const raw = "WDL***123456";
    const kept = licence.canonicalize(raw, us).includes("*");
    expect(kept || !formatsLosslessly(licence, raw, us)).toBe(true);
    const postal = formatter("address", "postal", "postalCode");
    expect(postal.validate("D02 X285").ok).toBe(true);
    expect(postal.validate("D02X285", { values: { country: "GB" } }).ok).toBe(
      false,
    );
    const amex = { values: { brand: "Visa", number: "378282246310005" } };
    expect(formatter("card", "code").canonicalize("1234", amex)).toBe("1234");
    const id = formatter("identity-document", "documentNumber");
    const card = {
      values: { issuingCountry: "US", documentKind: "Resident card" },
    };
    expect(id.formatDisplay("000123456", card)).toBe("000123456");
    expect(id.validate("000123456", card).ok).toBe(true);
    const de = {
      values: { issuingCountry: "DE", documentKind: "Taxpayer ID" },
    };
    expect(id.canonicalize("12345678901", de)).toBe("12345678901");
    expect(postal.canonicalize("C1425ABC")).toBe("C1425ABC");
  });
});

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
        values("contact", { phones: ["+10005551212", "4155551212"] }),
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
