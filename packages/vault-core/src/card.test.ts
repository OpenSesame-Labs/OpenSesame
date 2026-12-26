import { describe, expect, it } from "vitest";
import {
  abaCheckDigit,
  abaValid,
  cardBrandByName,
  cardChecksumValid,
  detectCardBrand,
  formatCardNumber,
  ibanCheckDigits,
  ibanMod97,
  validIban,
} from "./card.js";

describe("payment cards", () => {
  it("infers a brand only when the prefix, length and checksum agree", () => {
    expect(detectCardBrand("4111 1111 1111 1111")?.name).toBe("Visa");
    expect(detectCardBrand("5555555555554444")?.name).toBe("Mastercard");
    expect(detectCardBrand("378282246310005")?.name).toBe("American Express");
    expect(detectCardBrand("6011111111111117")?.name).toBe("Discover");
    expect(detectCardBrand("3530111333300000")?.name).toBe("JCB");
    expect(detectCardBrand("4111111111111112")).toBeNull();
    expect(detectCardBrand("1234567812345670")).toBeNull();
  });

  it("keeps a manual brand addressable by name", () => {
    expect(cardBrandByName("visa")?.id).toBe("visa");
    expect(cardBrandByName("American Express")?.id).toBe("amex");
    expect(cardBrandByName("My credit union")).toBeNull();
  });

  it("groups a number by the brand, and leaves an unknown one in fours", () => {
    expect(formatCardNumber("4111111111111111")).toBe("4111 1111 1111 1111");
    expect(formatCardNumber("378282246310005", "American Express")).toBe(
      "3782 822463 10005",
    );
    expect(formatCardNumber("1234567812345670")).toBe("1234 5678 1234 5670");
  });

  it("checks the checksum itself", () => {
    expect(cardChecksumValid("4111111111111111")).toBe(true);
    expect(cardChecksumValid("4111111111111112")).toBe(false);
    expect(cardChecksumValid("")).toBe(false);
  });
});

const GB_BBAN = "WEST12345698765432";
const GB_IBAN = "GB82WEST12345698765432";
const DE_IBAN = "DE89370400440532013000";

describe("banking checksums", () => {
  it("accepts the published GB and DE IBAN examples", () => {
    expect(ibanCheckDigits("GB", GB_BBAN)).toBe("82");
    expect(validIban(GB_IBAN)).toBe(true);
    expect(ibanMod97(`${GB_IBAN.slice(4)}${GB_IBAN.slice(0, 4)}`)).toBe(1);
    expect(ibanCheckDigits("DE", "370400440532013000")).toBe("89");
    expect(validIban(DE_IBAN)).toBe(true);
  });

  it("rejects a bad check digit, lowercase, and a spaced IBAN", () => {
    expect(validIban("GB82WEST12345698765433")).toBe(false);
    expect(validIban(GB_IBAN.toLowerCase())).toBe(false);
    expect(validIban("GB82 WEST 1234 5698 7654 32")).toBe(false);
    expect(validIban("GB82")).toBe(false);
  });

  it("builds a check digit that validates", () => {
    const bban = "ABCD12345678901234";
    const iban = `GB${ibanCheckDigits("GB", bban)}${bban}`;
    expect(validIban(iban)).toBe(true);
  });

  it("checks the ABA 3-7-1 weights", () => {
    expect(abaCheckDigit("02100002")).toBe(1);
    expect(abaValid("021000021")).toBe(true);
    expect(abaValid("021000022")).toBe(false);
    expect(abaValid("02100002")).toBe(false);
    expect(abaValid("0210000210")).toBe(false);
    expect(abaValid("0210-0002-1")).toBe(false);
  });
});
