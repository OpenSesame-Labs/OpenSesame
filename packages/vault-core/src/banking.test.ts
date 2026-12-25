import { describe, expect, it } from "vitest";
import {
  abaCheckDigit,
  abaValid,
  ibanCheckDigits,
  ibanMod97,
  validIban,
} from "./banking.js";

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
