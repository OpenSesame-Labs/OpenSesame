import { cardChecksumValid, ibanCheckDigits } from "@opensesame/vault-core";
import { describe, expect, it } from "vitest";
import { COUNTRIES } from "../countries.js";
import {
  type FieldFormatter,
  type FieldFormatterContext,
  applyFieldEdit,
  fieldFormatterFor,
  formatCardExpiry,
  normalizeCountryCode,
} from "./index.js";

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

const usCa: FieldFormatterContext = {
  values: { issuingCountry: "US", issuingRegion: "CA" },
};
const addressUs: FieldFormatterContext = { values: { country: "US" } };
const addressCa: FieldFormatterContext = { values: { country: "CA" } };
const addressGb: FieldFormatterContext = { values: { country: "GB" } };
const addressNl: FieldFormatterContext = { values: { country: "NL" } };
const ssn: FieldFormatterContext = {
  values: { issuingCountry: "US", documentKind: "Social Security Number" },
};

describe("field formatter registry", () => {
  it("covers the builtin typed fields", () => {
    for (const key of [
      "card.number card.expMonth card.expYear card.code",
      "bank-account.iban bank-account.routingNumber bank-account.swift",
      "bank-account.accountNumber bank-account.pin bank-account.branchPhone",
      "drivers-license.licenseNumber passport.documentNumber",
      "identity-document.documentNumber health-insurance.memberId",
      "health-insurance.groupNumber health-insurance.memberServices",
      "membership.memberNumber membership.memberId membership.phone",
      "contact.phones address.phone crypto-wallet.address",
      "crypto-wallet.addresses software-license.licenseKey",
    ]
      .join(" ")
      .split(" ")) {
      const dot = key.indexOf(".");
      expect(
        fieldFormatterFor(key.slice(0, dot), key.slice(dot + 1)),
        key,
      ).not.toBeNull();
    }
    expect(fieldFormatterFor("address", "postal", "postalCode")).not.toBeNull();
    expect(fieldFormatterFor("address", "postal", "country")).not.toBeNull();
    expect(
      fieldFormatterFor("contact", "address", "postalCode"),
    ).not.toBeNull();
    expect(
      fieldFormatterFor("bank-account", "branchAddress", "country"),
    ).not.toBeNull();
    expect(fieldFormatterFor("note", "body")).toBeNull();
    expect(fieldFormatterFor("card", "number", "nope")).toBeNull();
  });
});

describe("card formatters", () => {
  const number = formatter("card", "number");
  const month = formatter("card", "expMonth");
  const year = formatter("card", "expYear");
  const code = formatter("card", "code");

  it("groups a valid number, rejects a bad check digit, and round-trips", () => {
    expect(number.formatDisplay("4242424242424242")).toBe(
      "4242 4242 4242 4242",
    );
    expect(number.validate("4242 4242 4242 4242").ok).toBe(true);
    expect(number.validate("4242424242424243").ok).toBe(false);
    expect(number.validate("").ok).toBe(true);
    expect(number.validate("4242").ok).toBe(true);
    roundTrip(number, "4242424242424242");
    roundTrip(number, "4111");
  });

  it("does not truncate a Visa PAN to a shorter sibling brand", () => {
    const staleAmex = { values: { brand: "American Express" } };
    const visa16 = "4242424242424242";
    expect(
      number.applyEdit(visa16, visa16.length, visa16.length, staleAmex).value,
    ).toBe("4242 4242 4242 4242");
  });

  it("uses Amex gaps and a four-digit security code", () => {
    const amex = { values: { brand: "American Express" } };
    expect(number.formatDisplay("378282246310005", amex)).toBe(
      "3782 822463 10005",
    );
    expect(number.validate("378282246310005").ok).toBe(true);
    expect(number.validate("378282246310006").ok).toBe(false);
    expect(code.applyEdit("1234", 4, 4, amex).value).toBe("1234");
    expect(code.validate("123", amex).ok).toBe(true);
    expect(
      code.applyEdit("12345", 5, 5, { values: { brand: "Visa" } }).value,
    ).toBe("123");
    expect(code.inputAttributes().autoComplete).toBe("cc-csc");
  });

  it("puts the caret after an auto-inserted space and strips a paste", () => {
    expect(edit(number, "4111")).toEqual({
      value: "4111 ",
      selectionStart: 5,
      selectionEnd: 5,
    });
    expect(edit(number, "41111")).toEqual({
      value: "4111 1",
      selectionStart: 6,
      selectionEnd: 6,
    });
    expect(edit(number, "4111a").value).toBe("4111 ");
    const pasted = edit(number, "4111-1111-1111-1111");
    expect(pasted.value).toBe("4111 1111 1111 1111");
    expect(pasted.selectionStart).toBe(pasted.value.length);
    expect(number.inputAttributes().inputMode).toBe("numeric");
  });

  it("checks the month and shows MM/YY when both parts are present", () => {
    expect(month.validate("13").ok).toBe(false);
    expect(month.validate("00").ok).toBe(false);
    expect(month.validate("1").ok).toBe(true);
    expect(month.validate("12").ok).toBe(true);
    expect(year.validate("20").ok).toBe(true);
    expect(year.validate("1899").ok).toBe(false);
    expect(year.validate("2028").ok).toBe(true);
    expect(formatCardExpiry("1", "2028")).toBe("01/28");
    expect(formatCardExpiry("12", "28")).toBe("12/28");
    expect(formatCardExpiry("12", "")).toBe("");
    expect(formatCardExpiry("", "28")).toBe("");
    expect(formatCardExpiry("05", "202")).toBe("");
    expect(formatCardExpiry("05", "2")).toBe("");
  });

  it("waits to check Luhn until a full published length", () => {
    expect(number.validate("9".repeat(16)).ok).toBe(true);
    const nineteen = "9".repeat(19);
    expect(cardChecksumValid(nineteen)).toBe(false);
    expect(number.validate(nineteen).ok).toBe(false);
    expect(number.validate("501800000000").ok).toBe(true);
    expect(number.validate("501800000000000").ok).toBe(true);
    const maestro16 = "5018000000000000";
    expect(cardChecksumValid(maestro16)).toBe(false);
    expect(number.validate(maestro16).ok).toBe(false);
    const visa13 = "4111111111111";
    expect(cardChecksumValid(visa13)).toBe(false);
    expect(number.validate(visa13).ok).toBe(true);
    const diners14 = "30569309025904";
    expect(cardChecksumValid(diners14)).toBe(true);
    expect(number.validate(`${diners14.slice(0, 13)}0`).ok).toBe(false);
  });
});

describe("bank account formatters", () => {
  const iban = formatter("bank-account", "iban");
  const routing = formatter("bank-account", "routingNumber");
  const swift = formatter("bank-account", "swift");
  const account = formatter("bank-account", "accountNumber");
  const pin = formatter("bank-account", "pin");

  it("checks and groups an IBAN", () => {
    const canonical = "GB82WEST12345698765432";
    expect(iban.formatDisplay(canonical)).toBe("GB82 WEST 1234 5698 7654 32");
    expect(iban.validate("GB82 WEST 1234 5698 7654 32").ok).toBe(true);
    expect(iban.validate("GB82WEST12345698765433").ok).toBe(false);
    expect(iban.validate("GB82").ok).toBe(true);
    const dxTypo = `DX${"DE89370400440532013000".slice(2)}`;
    expect(iban.validate(dxTypo).ok).toBe(false);
    expect(edit(iban, "gb82")).toEqual({
      value: "GB82 ",
      selectionStart: 5,
      selectionEnd: 5,
    });
    const pasted = edit(iban, "gb82 west 1234 5698 7654 32");
    expect(pasted.value).toBe("GB82 WEST 1234 5698 7654 32");
    expect(iban.canonicalize(pasted.value)).toBe(canonical);
    expect(applyFieldEdit(iban, "gb82 west", 9, 9)).toEqual({
      canonical: "GB82WEST",
      display: "GB82 WEST ",
      selectionStart: 10,
      selectionEnd: 10,
    });
    roundTrip(iban, canonical);
    expect(iban.inputAttributes().autoCapitalize).toBe("characters");
    const bban = "002048000020100120361";
    const ly = `LY${ibanCheckDigits("LY", bban)}${bban}`;
    expect(ly).toHaveLength(25);
    expect(iban.validate(ly).ok).toBe(true);
    expect(iban.canonicalize(`${ly}99`)).toBe(ly);
    expect(iban.formatDisplay(ly).replaceAll(" ", "")).toBe(ly);
    const maBban = "002090000007800000123456";
    const ma = `MA${ibanCheckDigits("MA", maBban)}${maBban}`;
    expect(ma).toHaveLength(28);
    expect(iban.validate(ma).ok).toBe(true);
    expect(iban.canonicalize(`${ma}99`)).toBe(ma);
  });

  it("checks an ABA routing number and groups it", () => {
    expect(routing.formatDisplay("021000021")).toBe("021 000 021");
    expect(routing.validate("0210-0002-1").ok).toBe(true);
    expect(routing.validate("021000022").ok).toBe(false);
    expect(routing.validate("021").ok).toBe(true);
    expect(edit(routing, "021")).toEqual({
      value: "021 ",
      selectionStart: 4,
      selectionEnd: 4,
    });
    roundTrip(routing, "021000021");
  });

  it("formats SWIFT, account numbers, and PINs", () => {
    expect(swift.formatDisplay("deutdeff")).toBe("DEUT DE FF");
    expect(swift.formatDisplay("DEUTDEFF500")).toBe("DEUT DE FF 500");
    expect(swift.validate("DEUTDEFF").ok).toBe(true);
    expect(swift.validate("DEUT").ok).toBe(true);
    expect(edit(swift, "DEUT").value).toBe("DEUT ");
    expect(edit(swift, "12DEUTDEFF").value.startsWith("DEUT")).toBe(true);
    roundTrip(swift, "DEUTDEFF");
    expect(edit(account, "12345").value).toBe("1234 5");
    expect(account.validate("12").ok).toBe(true);
    expect(account.validate("12345678").ok).toBe(true);
    roundTrip(account, "12345678");
    expect(edit(pin, "12ab").value).toBe("12");
    expect(pin.validate("1234").ok).toBe(true);
    expect(pin.validate("").ok).toBe(true);
    expect(pin.inputAttributes().enterKeyHint).toBe("done");
  });
});

describe("phone formatter", () => {
  const phone = formatter("contact", "phones");

  it("formats NANP, rejects a bad area code, and keeps the caret", () => {
    expect(phone.formatDisplay("4155551212")).toBe("(415) 555-1212");
    expect(phone.validate("(415) 555-1212").ok).toBe(true);
    expect(phone.validate("0005551212").ok).toBe(false);
    expect(phone.validate("415").ok).toBe(true);
    expect(edit(phone, "415")).toEqual({
      value: "(415) ",
      selectionStart: 6,
      selectionEnd: 6,
    });
    expect(edit(phone, "415-555-1212").value).toBe("(415) 555-1212");
    roundTrip(phone, "4155551212");
    expect(phone.formatDisplay("+442079460958")).toBe("+442 079 460 958");
    roundTrip(phone, "+442079460958");
    expect(
      formatter("bank-account", "branchPhone").formatDisplay("4155551212"),
    ).toBe("(415) 555-1212");
    expect(phone.inputAttributes().inputMode).toBe("tel");
  });

  it("does not invent a plus for a bare 11-digit NANP number", () => {
    expect(phone.formatDisplay("14155551212")).toBe("1 (415) 555-1212");
    expect(phone.formatDisplay("14155551212").includes("+")).toBe(false);
    roundTrip(phone, "14155551212");
    expect(phone.validate("14155551212").ok).toBe(true);
    expect(phone.validate("10005551212").ok).toBe(false);
    expect(phone.formatDisplay("+14155551212")).toBe("+1 (415) 555-1212");
    roundTrip(phone, "+14155551212");
    expect(phone.validate("+14155551212").ok).toBe(true);
    expect(phone.validate("+141555512121").ok).toBe(false);
    expect(phone.formatDisplay("1202555123")).toBe("1 (202) 555-123");
    expect(phone.validate("1202555123").ok).toBe(true);
  });
});

describe("driving licence numbers", () => {
  const license = formatter("drivers-license", "licenseNumber");

  it("uses the state pattern and falls back outside the US", () => {
    expect(license.validate("A1234567", usCa).ok).toBe(true);
    expect(license.validate("a123-4567", usCa).ok).toBe(true);
    expect(license.validate("12345678", usCa).ok).toBe(false);
    expect(license.validate("A123", usCa).ok).toBe(true);
    const virginia = {
      values: { issuingCountry: "US", issuingRegion: "Virginia" },
    };
    expect(license.validate("A12345678", virginia).ok).toBe(true);
    expect(license.validate("123456789", virginia).ok).toBe(true);
    expect(license.validate("A1234567", virginia).ok).toBe(true);
    expect(license.validate("12345678", virginia).ok).toBe(true);
    expect(license.validate("1234567890", virginia).ok).toBe(false);
    expect(
      license.validate("12345678", {
        values: { issuingCountry: "US", issuingRegion: "Texas" },
      }).ok,
    ).toBe(true);
    expect(
      license.validate("A1234567", {
        values: { issuingCountry: "Canada", issuingRegion: "Ontario" },
      }).ok,
    ).toBe(true);
    expect(license.formatDisplay("a1234567", usCa)).toBe("A1234567");
    roundTrip(license, "A1234567", usCa);
    expect(edit(license, "A123-4567", "A123-4567".length, usCa).value).toBe(
      "A1234567",
    );
  });
});

describe("passport and identity numbers", () => {
  const passport = formatter("passport", "documentNumber");
  const identity = formatter("identity-document", "documentNumber");
  const country = formatter("passport", "issuingCountry");

  it("checks a passport number against the issuing country", () => {
    const us = { values: { issuingCountry: "US" } };
    expect(passport.validate("123456789", us).ok).toBe(true);
    expect(passport.validate("12345678", us).ok).toBe(true);
    expect(passport.validate("ABCDEFGHI", us).ok).toBe(false);
    expect(
      passport.validate("AB123456", { values: { issuingCountry: "CA" } }).ok,
    ).toBe(true);
    expect(
      passport.validate("ABC123", { values: { issuingCountry: "MX" } }).ok,
    ).toBe(true);
    roundTrip(passport, "123456789", us);
    expect(country.canonicalize("United States")).toBe("US");
    expect(country.canonicalize("gbr")).toBe("GB");
    expect(country.validate("U").ok).toBe(true);
    expect(country.validate("US").ok).toBe(true);
    expect(country.canonicalize("United")).toBe("United");
    expect(country.formatDisplay("United St")).toBe("United St");
    expect(normalizeCountryCode("United States")).toBe("US");
    expect(normalizeCountryCode("China")).toBe("CN");
    expect(normalizeCountryCode("CH")).toBe("CH");
    expect(normalizeCountryCode("Switzerland")).toBe("CH");
    expect(normalizeCountryCode("Chile")).toBe("CL");
    expect(normalizeCountryCode("Chad")).toBe("TD");
    expect(normalizeCountryCode("Cambodia")).toBe("KH");
    expect(normalizeCountryCode("CHN")).toBe("CN");
    expect(normalizeCountryCode("CHE")).toBe("CH");
    expect(normalizeCountryCode("UK")).toBe("GB");
    for (const entry of COUNTRIES) {
      expect(normalizeCountryCode(entry.name), entry.name).toBe(entry.code);
      expect(normalizeCountryCode(entry.code), entry.code).toBe(entry.code);
    }
  });

  it("groups a Social Security number and rejects a reserved area", () => {
    expect(identity.formatDisplay("123456789", ssn)).toBe("123-45-6789");
    expect(identity.validate("123-45-6789", ssn).ok).toBe(true);
    expect(identity.validate("000-12-3456", ssn).ok).toBe(false);
    expect(identity.validate("666-12-3456", ssn).ok).toBe(false);
    expect(identity.validate("12345", ssn).ok).toBe(true);
    expect(edit(identity, "123", 3, ssn)).toEqual({
      value: "123-",
      selectionStart: 4,
      selectionEnd: 4,
    });
    const pasted = edit(identity, "123 45 6789", "123 45 6789".length, ssn);
    expect(pasted.value).toBe("123-45-6789");
    roundTrip(identity, "123456789", ssn);
  });
});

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
  const key = formatter("software-license", "licenseKey");
  const hex = "550e8400e29b41d4a716446655440000";
  const shown = "550e8400-e29b-41d4-a716-446655440000";

  it("inserts UUID hyphens and rejects a bad version nibble", () => {
    expect(key.formatDisplay(hex)).toBe(shown);
    expect(key.validate(shown).ok).toBe(true);
    expect(key.validate(`urn:uuid:${shown.toUpperCase()}`).ok).toBe(true);
    expect(key.validate(`${hex.slice(0, 12)}0${hex.slice(13)}`).ok).toBe(false);
    expect(key.validate("550e8400").ok).toBe(true);
    expect(edit(key, "550e8400")).toEqual({
      value: "550e8400-",
      selectionStart: 9,
      selectionEnd: 9,
    });
    expect(edit(key, shown).value).toBe(shown);
    roundTrip(key, hex);
  });
});
