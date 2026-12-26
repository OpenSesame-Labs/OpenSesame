import { describe, expect, it } from "vitest";
import { COUNTRIES, isCountryNamePrefix } from "../countries.js";
import {
  type FieldFormatter,
  type FieldFormatterContext,
  applyFieldEdit,
  fieldFormatterFor,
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

describe("the security code follows the number's own brand", () => {
  const code = formatter("card", "code");

  it("keeps four digits under a stale Visa brand beside an Amex number", () => {
    const stale = { values: { number: "378282246310005", brand: "Visa" } };
    expect(applyFieldEdit(code, "1234", 4, 4, stale)).toEqual({
      canonical: "1234",
      display: "1234",
      selectionStart: 4,
      selectionEnd: 4,
    });
    expect(code.validate("1234", stale).ok).toBe(true);
  });

  it("stops at three digits under a stale Amex brand beside a Visa number", () => {
    const stale = {
      values: { number: "4242424242424242", brand: "American Express" },
    };
    expect(applyFieldEdit(code, "1234", 4, 4, stale)).toEqual({
      canonical: "123",
      display: "123",
      selectionStart: 3,
      selectionEnd: 3,
    });
    expect(code.validate("123", stale).ok).toBe(true);
  });

  it("still follows the brand while the number is empty", () => {
    const amex = { values: { number: "", brand: "American Express" } };
    const visa = { values: { number: "", brand: "Visa" } };
    expect(code.canonicalize("1234", amex)).toBe("1234");
    expect(code.canonicalize("1234", visa)).toBe("123");
  });
});

describe("typing a country name", () => {
  const country = formatter("passport", "issuingCountry");

  it("is left as typed until it resolves to a code", () => {
    expect(normalizeCountryCode("Un")).toBe("Un");
    expect(normalizeCountryCode("Uni")).toBe("Uni");
    expect(normalizeCountryCode("CHI")).toBe("CHI");
    expect(normalizeCountryCode("Chi")).toBe("Chi");
    expect(normalizeCountryCode("United St")).toBe("United St");
    expect(normalizeCountryCode("united states")).toBe("US");
    expect(normalizeCountryCode("U.S.A.")).toBe("US");
    expect(normalizeCountryCode("gbr")).toBe("GB");
    expect(normalizeCountryCode("   ")).toBe("");
  });

  it("leaves the caret where the person typed inside an unfinished name", () => {
    expect(applyFieldEdit(country, "United St", 7, 7)).toEqual({
      canonical: "United St",
      display: "United St",
      selectionStart: 7,
      selectionEnd: 7,
    });
    expect(
      applyFieldEdit(country, "South Georgia and the", 15, 15).selectionStart,
    ).toBe(15);
    expect(
      applyFieldEdit(country, "South Georgia and the", 15, 15).selectionEnd,
    ).toBe(15);
    // A selection across the space keeps both ends.
    expect(applyFieldEdit(country, "United St", 6, 8)).toEqual({
      canonical: "United St",
      display: "United St",
      selectionStart: 6,
      selectionEnd: 8,
    });
  });

  it("lands at the end when the finished name resolves to its code", () => {
    expect(applyFieldEdit(country, "United States", 14, 14)).toEqual({
      canonical: "US",
      display: "US",
      selectionStart: 2,
      selectionEnd: 2,
    });
  });

  it("accepts a name that can still finish and refuses one that cannot", () => {
    expect(country.validate("").ok).toBe(true);
    expect(country.validate("U").ok).toBe(true);
    expect(country.validate("US").ok).toBe(true);
    expect(country.validate("gbr").ok).toBe(true);
    expect(country.validate("United").ok).toBe(true);
    expect(country.validate("United St").ok).toBe(true);
    expect(country.validate("UnitedStates").ok).toBe(true);
    expect(country.validate("Cote d'I").ok).toBe(true);
    expect(country.validate("Xx").ok).toBe(false);
    expect(country.validate("United States of Europ").ok).toBe(false);
    expect(country.validate("   ").ok).toBe(true);
  });

  it("does not block a save on an unfinished country name", () => {
    const address: FieldFormatterContext = { values: { country: "United St" } };
    const passport = formatter("passport", "documentNumber");
    expect(passport.validate("123456789", address).ok).toBe(true);
  });
});

describe("isCountryNamePrefix", () => {
  it("ignores case, accents, spacing and punctuation", () => {
    expect(isCountryNamePrefix("u")).toBe(true);
    expect(isCountryNamePrefix("united st")).toBe(true);
    expect(isCountryNamePrefix("United-St")).toBe(true);
    expect(isCountryNamePrefix("UNITEDSTATES")).toBe(true);
    expect(isCountryNamePrefix("cote d'iv")).toBe(true);
    expect(isCountryNamePrefix("ivory")).toBe(true);
    expect(isCountryNamePrefix("dr c")).toBe(true);
  });

  it("is false for text no country starts with, and for nothing", () => {
    expect(isCountryNamePrefix("xx")).toBe(false);
    expect(isCountryNamePrefix("united states of europ")).toBe(false);
    expect(isCountryNamePrefix("")).toBe(false);
    expect(isCountryNamePrefix("  ")).toBe(false);
  });

  it("accepts every strict prefix of every country name", () => {
    expect(isCountryNamePrefix("X")).toBe(false);
    for (const { name } of COUNTRIES) {
      const bare = name.replaceAll(/[^\p{L} ]/gu, "");
      for (let length = 1; length < bare.length; length += 1) {
        const prefix = bare.slice(0, length).trimEnd();
        if (prefix) {
          expect(isCountryNamePrefix(prefix), `${name} · ${prefix}`).toBe(true);
        }
      }
    }
  });
});
