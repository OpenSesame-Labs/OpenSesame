import { describe, expect, it } from "vitest";
import cases from "../../../spec/conformance/otp-cases.json" with {
  type: "json",
};
import {
  type TotpConfig,
  TotpParseError,
  decodeBase32,
  hotpCode,
  parseHotp,
  parseTotp,
  parseTotpFixed,
  secondsRemaining,
  totpCode,
  totpCodeFixed,
  totpSeams,
  totpSetupUri,
} from "./totp.js";

/** RFC 6238 Appendix B public test seeds, never production factor material. */
const RFC_SEED = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
const vectors = [
  [59, "94287082", "46119246", "90693936"],
  [1_111_111_109, "07081804", "68084774", "25091201"],
  [1_111_111_111, "14050471", "67062674", "99943326"],
  [1_234_567_890, "89005924", "91819424", "93441116"],
  [2_000_000_000, "69279037", "90698825", "38618901"],
  [20_000_000_000, "65353130", "77737706", "47863826"],
] as const;

function uri(digits: number, algorithm = "SHA1"): string {
  return `otpauth://totp/Example:alice@example.com?secret=${RFC_SEED}&issuer=Example&digits=${digits}&algorithm=${algorithm}&period=30`;
}

describe("base32", () => {
  it("decodes the RFC seed to its ASCII bytes", () => {
    expect(new TextDecoder().decode(decodeBase32(RFC_SEED))).toBe(
      "12345678901234567890",
    );
  });

  it("tolerates padding, spaces, and lowercase", () => {
    expect(decodeBase32("jbsw y3dp ehpk 3pxp")).toEqual(
      decodeBase32("JBSWY3DPEHPK3PXP"),
    );
  });

  it("names the offending character", () => {
    expect(() => decodeBase32("ABC1")).toThrow(TotpParseError);
    expect(() => decodeBase32("ABC1")).toThrow(/"1"/);
  });

  it("rejects an empty secret", () => {
    expect(() => decodeBase32("   ")).toThrow(TotpParseError);
  });
});

describe("RFC 6238 test vectors (SHA-1, 8 digits)", () => {
  for (const [seconds, expected] of vectors) {
    it(`T=${seconds} produces ${expected}`, async () => {
      const config = parseTotp(uri(8));
      await expect(totpCode(config, seconds * 1000)).resolves.toBe(expected);
    });
  }
});

describe("RFC 4226 HOTP test vectors", () => {
  const config = parseHotp(
    `otpauth://hotp/Example:alice@example.com?secret=${RFC_SEED}&digits=6&counter=0`,
  );
  const expected =
    "755224 287082 359152 969429 338314 254676 287922 162583 399871 520489".split(
      " ",
    );
  for (const [counter, code] of expected.entries()) {
    it(`counter ${counter} produces ${code}`, async () => {
      await expect(hotpCode(config, counter)).resolves.toBe(code);
    });
  }

  it("requires an explicit non-negative counter", () => {
    expect(() => parseHotp(`otpauth://hotp/x?secret=${RFC_SEED}`)).toThrow(
      /counter/,
    );
    expect(() =>
      parseTotp(`otpauth://hotp/x?secret=${RFC_SEED}&counter=0`),
    ).toThrow(/not TOTP/);
  });
});

describe("parsing", () => {
  it("treats a bare string as a 6-digit SHA-1 seed on a 30 second period", () => {
    const config = parseTotp(RFC_SEED);
    expect(config.digits).toBe(6);
    expect(config.period).toBe(30);
    expect(config.algorithm).toBe("SHA-1");
  });

  it("honours digits, period, and algorithm from an otpauth URI", () => {
    const config = parseTotp(uri(8, "SHA256"));
    expect(config.digits).toBe(8);
    expect(config.algorithm).toBe("SHA-256");
  });

  it("rejects an otpauth URI with no secret", () => {
    expect(() => parseTotp("otpauth://totp/Example?issuer=Example")).toThrow(
      TotpParseError,
    );
  });

  it("truncates to the requested digit count", async () => {
    const six = await totpCode(parseTotp(uri(6)), 59_000);
    expect(six).toBe("287082");
    expect(six).toHaveLength(6);
  });
});

describe("period countdown", () => {
  it("reports the seconds left in the current window", () => {
    expect(secondsRemaining(30, 0)).toBe(30);
    expect(secondsRemaining(30, 29_000)).toBe(1);
    expect(secondsRemaining(30, 30_000)).toBe(30);
  });
});

describe("totpSetupUri", () => {
  it("passes a valid otpauth URI through", () => {
    const input = uri(6);
    expect(totpSetupUri(input)).toBe(input);
  });

  it("builds an otpauth URI from a bare seed", () => {
    const built = totpSetupUri(RFC_SEED, {
      label: "GitHub:ada",
      issuer: "GitHub",
    });
    expect(built.startsWith("otpauth://totp/")).toBe(true);
    expect(built).toContain(`secret=${RFC_SEED}`);
    expect(built).toContain("issuer=GitHub");
    expect(parseTotp(built).digits).toBe(6);
  });
});

it("scans long base32 padding suffixes once and rejects embedded padding", () => {
  expect(decodeBase32(`MY${"=".repeat(200_000)}`)).toEqual(decodeBase32("MY"));
  expect(() => decodeBase32(`MY${"=".repeat(200_000)}!`)).toThrow(
    TotpParseError,
  );
});

const algorithmSeeds = [
  ["SHA-1", "12345678901234567890", 1],
  ["SHA-256", "12345678901234567890123456789012", 2],
  [
    "SHA-512",
    "1234567890123456789012345678901234567890123456789012345678901234",
    3,
  ],
] as const;

function fixedUri(params: string): string {
  return `otpauth://totp/Example:test?secret=${RFC_SEED}&${params}`;
}

describe("fixed RFC 6238 bindings", () => {
  for (const [algorithm, seed, column] of algorithmSeeds) {
    for (const row of vectors) {
      const expected = row[column];
      it(`${algorithm} at ${row[0]} matches the independent RFC vector`, async () => {
        const config: TotpConfig = {
          secret: new TextEncoder().encode(seed),
          digits: 8,
          period: 30,
          algorithm,
        };
        const result = totpCodeFixed(config, row[0] * 1000);
        await expect(result).resolves.toBe(expected);
      });
    }
  }

  it("preserves legacy parsing, defaults and code interoperability", async () => {
    expect(parseTotpFixed).toBe(totpSeams.parseTotp);
    expect(totpCodeFixed).toBe(totpSeams.totpCode);
    const bare = parseTotpFixed(`  ${RFC_SEED.toLowerCase()}  `);
    expect(bare).toEqual(parseTotp(RFC_SEED));
    expect(new TextDecoder().decode(bare.secret)).toBe("12345678901234567890");
    expect(bare).toMatchObject({ digits: 6, period: 30, algorithm: "SHA-1" });
    await expect(totpCodeFixed(bare, 59_000)).resolves.toBe("287082");
    await expect(totpCode(bare, 59_000)).resolves.toBe("287082");
    const custom = fixedUri("digits=8&period=60&algorithm=SHA256");
    const configured = parseTotpFixed(custom);
    expect(configured).toEqual(parseTotp(custom));
    expect(configured.digits).toBe(8);
    expect(configured.period).toBe(60);
    expect(configured.algorithm).toBe("SHA-256");
  });

  for (const malformed of [
    "",
    "ABC1",
    fixedUri("digits=5"),
    fixedUri("digits=8&digits=6"),
    fixedUri("period=0"),
    fixedUri("algorithm=MD5"),
    fixedUri("period=30#fragment"),
    `otpauth://hotp/test?secret=${RFC_SEED}&counter=0`,
  ]) {
    it(`refuses invalid fixed-parser input ${JSON.stringify(malformed)}`, () => {
      expect(() => parseTotpFixed(malformed)).toThrow(TotpParseError);
      expect(() => parseTotp(malformed)).toThrow(TotpParseError);
    });
  }

  it("keeps fixed parsing and genuine HMAC independent of replacement seams", async () => {
    const original = { ...totpSeams };
    const config = parseTotpFixed(fixedUri("digits=8"));
    try {
      totpSeams.parseTotp = () => {
        throw new Error("replacement legacy parser");
      };
      totpSeams.totpCode = async () => "00000000";
      totpSeams.secondsRemaining = () => -1;
      expect(() => parseTotp(RFC_SEED)).toThrow("replacement legacy parser");
      await expect(totpCode(config, 59_000)).resolves.toBe("00000000");
      expect(secondsRemaining(30, 59_000)).toBe(-1);
      expect(parseTotpFixed(fixedUri("digits=8"))).toEqual(config);
      expect(() => parseTotpFixed(fixedUri("digits=5"))).toThrow(
        TotpParseError,
      );
      await expect(totpCodeFixed(config, 59_000)).resolves.toBe("94287082");
      expect(parseTotpFixed).toBe(original.parseTotp);
      expect(totpCodeFixed).toBe(original.totpCode);
    } finally {
      Object.assign(totpSeams, original);
    }
    expect(parseTotp(RFC_SEED)).toEqual(parseTotpFixed(RFC_SEED));
    await expect(totpCode(config, 59_000)).resolves.toBe("94287082");
  });
});

// ADR 0139: the same cases crates/authenticator-core runs.

const hex = (bytes: Uint8Array) =>
  [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");

for (const [name, parse] of [
  ["parseTotp", parseTotp],
  ["parseHotp", parseHotp],
] as const) {
  describe(`otp conformance: ${name}`, () => {
    for (const row of cases[name]) {
      it(row.name, () => {
        if (!("expect" in row) || row.expect === undefined) {
          expect(() => parse(row.input)).toThrow();
          return;
        }
        const config = parse(row.input);
        const { secretHex, ...settings } = row.expect;
        expect({ ...config, secret: hex(config.secret) }).toEqual({
          ...settings,
          secret: secretHex,
        });
      });
    }
  });
}

describe("otp conformance: codes", () => {
  it.each(cases.codes)("$name", async (c) => {
    const code =
      c.kind === "hotp"
        ? await hotpCode(parseHotp(c.uri), c.counter)
        : await totpCode(parseTotp(c.uri), (c.atSeconds ?? 0) * 1000);
    expect(code).toBe(c.code);
  });
});
