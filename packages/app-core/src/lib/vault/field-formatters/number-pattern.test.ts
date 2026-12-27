import { describe, expect, it } from "vitest";
import { COUNTRIES, countryCode } from "../countries.js";
import { numberPattern } from "./number-pattern.js";

describe("document-number shapes", () => {
  it("takes a finished value and everything on the way to it", () => {
    const licence = numberPattern("LD7|D9");
    for (const value of ["", "A", "A123", "A1234567", "1", "123456789"]) {
      expect(licence.fits(value), value).toBe(true);
    }
    for (const value of ["AB", "1A", "A12345678", "1234567890"]) {
      expect(licence.fits(value), value).toBe(false);
    }
    expect(licence.max).toBe(9);
  });

  it("reads ranges, either-kind runs, the star and literal letters", () => {
    expect(numberPattern("L2D2-5").max).toBe(7);
    expect(numberPattern("L2D2-5").fits("AB1234567")).toBe(false);
    expect(numberPattern("X4-20").fits("9Z")).toBe(true);
    expect(numberPattern("LW11").fits("D*01")).toBe(true);
    expect(numberPattern("LX11").fits("D*01")).toBe(false);
    expect(numberPattern("D8|D7a").fits("1234567A")).toBe(true);
    expect(numberPattern("D8|D7a").fits("1234567B")).toBe(false);
  });
});

describe("countries", () => {
  it("names every ISO 3166-1 code once", () => {
    expect(COUNTRIES).toHaveLength(249);
    expect(new Set(COUNTRIES.map(({ code }) => code)).size).toBe(249);
    for (const { code, name } of COUNTRIES) {
      expect(name, code).not.toBe(code);
      expect(countryCode(name), name).toBe(code);
    }
  });

  it("still reads the formal ISO names, common aliases and alpha-3", () => {
    expect(countryCode("Korea, Republic of")).toBe("KR");
    expect(countryCode("Myanmar")).toBe("MM");
    expect(countryCode("Hong Kong")).toBe("HK");
    expect(countryCode("UK")).toBe("GB");
    expect(countryCode("deu")).toBe("DE");
    expect(countryCode("Atlantis")).toBeUndefined();
  });
});
