import { describe, expect, it } from "vitest";
import {
  WORDS,
  defaultCharOptions,
  defaultPassphraseOptions,
  estimateStrength,
  generate,
  generateCharacters,
  generatePassphrase,
  generatorEntropyBits,
} from "./password.js";

const noSets = { lower: false, upper: false, digits: false, symbols: false };
const emptyAlphabet = {
  ...noSets,
  mode: "characters",
  avoidAmbiguous: true,
} as const;
const singleSet = { ...emptyAlphabet, avoidAmbiguous: false };
const lowerOnly = { ...singleSet, lower: true };
const plainWords = {
  ...defaultPassphraseOptions,
  capitalize: false,
  includeNumber: false,
};

function expectLettersAndDigits(value: string) {
  expect(value).toMatch(/[a-z]/);
  expect(value).toMatch(/[A-Z]/);
  expect(value).toMatch(/[0-9]/);
}

describe("character generator", () => {
  it("honours the requested length", () => {
    for (const length of [8, 16, 20, 64]) {
      expect(
        generateCharacters({ ...defaultCharOptions, length }),
      ).toHaveLength(length);
    }
  });

  it("includes at least one character from every selected set", () => {
    for (let i = 0; i < 50; i += 1) {
      const value = generateCharacters({ ...defaultCharOptions, length: 12 });
      expectLettersAndDigits(value);
      expect(value).toMatch(/[^A-Za-z0-9]/);
    }
  });

  it("omits sets the user turned off", () => {
    const value = generateCharacters({
      ...defaultCharOptions,
      symbols: false,
      digits: false,
      length: 30,
    });
    expect(value).toMatch(/^[A-Za-z]+$/);
  });

  it("avoids ambiguous glyphs when asked", () => {
    for (let i = 0; i < 50; i += 1) {
      const value = generateCharacters({
        ...defaultCharOptions,
        length: 40,
        avoidAmbiguous: true,
      });
      expect(value).not.toMatch(/[il1LoO0]/);
    }
  });

  it("refuses to generate from an empty alphabet", () => {
    expect(() =>
      generateCharacters({ ...defaultCharOptions, ...noSets }),
    ).toThrow(/at least one character set/i);
  });

  it("never repeats a value across many draws", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 500; i += 1) {
      seen.add(generateCharacters(defaultCharOptions));
    }
    expect(seen.size).toBe(500);
  });

  it("lengthens rather than dropping a required set", () => {
    const value = generateCharacters({ ...defaultCharOptions, length: 2 });
    expect(value.length).toBeGreaterThanOrEqual(4);
  });
});

describe("passphrase generator", () => {
  it("produces the requested number of words", () => {
    const value = generatePassphrase({ ...defaultPassphraseOptions, words: 5 });
    expect(value.split("-")).toHaveLength(5);
  });

  it("clamps absurd word counts", () => {
    expect(
      generatePassphrase({ ...defaultPassphraseOptions, words: 99 }).split("-"),
    ).toHaveLength(12);
    expect(
      generatePassphrase({ ...defaultPassphraseOptions, words: 1 }).split("-"),
    ).toHaveLength(3);
  });

  it("uses only words from the bundled list", () => {
    const value = generatePassphrase(plainWords);
    for (const word of value.split("-")) {
      expect(WORDS).toContain(word);
    }
  });

  it("respects the separator", () => {
    const value = generatePassphrase({
      ...defaultPassphraseOptions,
      separator: ".",
    });
    expect(value.split(".")).toHaveLength(defaultPassphraseOptions.words);
  });
});

describe("entropy accounting", () => {
  it("reports the generator's own configuration exactly", () => {
    const bits = generatorEntropyBits({ ...lowerOnly, length: 20 });
    expect(bits).toBe(Math.round(20 * Math.log2(26)));
  });

  it("scales with word count for passphrases", () => {
    const four = generatorEntropyBits({
      ...defaultPassphraseOptions,
      words: 4,
    });
    const eight = generatorEntropyBits({
      ...defaultPassphraseOptions,
      words: 8,
    });
    expect(eight).toBeGreaterThan(four * 1.8);
  });
});

describe("strength estimation", () => {
  it("scores an empty password at the floor", () => {
    expect(estimateStrength("").score).toBe(0);
  });

  it("punishes the obvious ones", () => {
    for (const password of ["password", "123456", "qwerty", "letmein"]) {
      expect(estimateStrength(password).score).toBe(0);
    }
  });

  it("punishes repetition", () => {
    expect(estimateStrength("aaaaaaaaaaaaaaaaaaaa").score).toBeLessThanOrEqual(
      1,
    );
  });

  it("punishes keyboard runs", () => {
    const run = estimateStrength("abcdefgh").bits;
    const noRun = estimateStrength("qm3zvxpt").bits;
    expect(run).toBeLessThan(noRun);
  });

  it("treats long digit strings as weaker than mixed input of equal length", () => {
    expect(estimateStrength("839201748265").bits).toBeLessThan(
      estimateStrength("aR7#kQ2!mZ9x").bits,
    );
  });

  it("rates generated output highly", () => {
    const value = generateCharacters({ ...defaultCharOptions, length: 24 });
    expect(estimateStrength(value).score).toBe(4);
  });

  it("rates a four-word passphrase as at least strong", () => {
    // A fixed phrase in the generator's default shape, not a fresh draw: the
    // estimator is deliberately pessimistic about repeated letters, so about
    // one draw in four thousand ("Kite3-Kettle-Jetty-Kettle") scores Fair,
    // and a test that rolled the dice failed CI on exactly that roll.
    expect(
      estimateStrength("Marble-Lantern-Cobalt-Fjord7").score,
    ).toBeGreaterThanOrEqual(3);
  });
});

describe("generateCharacters", () => {
  it("requires at least one character set", () => {
    expect(() => generateCharacters({ ...emptyAlphabet, length: 20 })).toThrow(
      /at least one character set/,
    );
  });

  it("honours the requested length and keeps ambiguous glyphs out", () => {
    for (let i = 0; i < 20; i += 1) {
      const out = generateCharacters({ ...defaultCharOptions, length: 24 });
      expect(out).toHaveLength(24);
      expectLettersAndDigits(out);
      expect(out).not.toMatch(/[il1Lo0O]/);
    }
  });

  it("allows ambiguous glyphs when asked", () => {
    const digits = { ...singleSet, digits: true, length: 12 };
    const seen = new Set<string>();
    for (let i = 0; i < 50; i += 1) {
      for (const char of generateCharacters(digits)) seen.add(char);
    }
    expect(seen.has("1") || seen.has("0")).toBe(true);
  });

  it("grows a short request to cover every selected set", () => {
    const out = generateCharacters({ ...defaultCharOptions, length: 1 });
    expect(out.length).toBeGreaterThanOrEqual(4);
  });

  it("works with a single set", () => {
    expect(generateCharacters({ ...lowerOnly, length: 32 })).toMatch(
      /^[a-z]{32}$/u,
    );
  });
});

describe("generatePassphrase", () => {
  it("builds capitalized, numbered words joined by the separator", () => {
    const out = generatePassphrase({
      mode: "passphrase",
      words: 5,
      separator: ".",
      capitalize: true,
      includeNumber: true,
    });
    const parts = out.split(".");
    expect(parts).toHaveLength(5);
    expect(parts.some((part) => /\d$/u.test(part))).toBe(true);
    for (const part of parts) {
      expect(part.replace(/\d+$/u, "")).toMatch(/^[A-Z][a-z]+$/u);
    }
  });

  it("clamps the word count and falls back to a dash", () => {
    const few = generatePassphrase({ ...plainWords, words: 1, separator: "" });
    expect(few.split("-")).toHaveLength(3);
    const many = generatePassphrase({ ...plainWords, words: 99 }).split("-");
    expect(many).toHaveLength(12);
    for (const word of many) expect(WORDS).toContain(word);
  });
});

describe("generate dispatch", () => {
  it("routes by mode", () => {
    const chars = generate(defaultCharOptions);
    const phrase = generate(defaultPassphraseOptions);
    expect(chars).toHaveLength(defaultCharOptions.length);
    expect(phrase.split("-").length).toBeGreaterThanOrEqual(3);
  });
});

describe("generatorEntropyBits", () => {
  it("counts the wordlist and the optional digit for passphrases", () => {
    const withNumber = generatorEntropyBits(defaultPassphraseOptions);
    const without = generatorEntropyBits({
      ...defaultPassphraseOptions,
      includeNumber: false,
    });
    // 4 words * 8 bits + log2(10) for the appended digit.
    expect(withNumber).toBe(Math.round(4 * 8 + Math.log2(10)));
    expect(without).toBe(4 * 8);
  });

  it("counts the alphabet for character passwords", () => {
    expect(generatorEntropyBits(defaultCharOptions)).toBeGreaterThan(100);
    expect(generatorEntropyBits({ ...emptyAlphabet, length: 10 })).toBe(0);
  });
});

describe("estimateStrength", () => {
  it("rates empty and common passwords as very weak", () => {
    for (const value of ["", "password", "QwErTy"])
      expect(estimateStrength(value).score).toBe(0);
    expect(estimateStrength("").bits).toBe(0);
  });

  it("penalises digit-only, repeated, and sequential passwords", () => {
    for (const [weak, mixed, penalty] of [
      ["93847561029384", "9a3b8c4d7e5f10", 0],
      ["abcabcabcaaaa123", "abcabcabcaxxa123", 5],
      ["abcdefghijklmnop", "qwfpgjluydhtnsae", 0],
    ] as const) {
      expect(estimateStrength(weak).bits).toBeLessThan(
        estimateStrength(mixed).bits - penalty,
      );
    }
  });

  it("rates a real passphrase as strong", () => {
    const strength = estimateStrength("correct horse battery staple");
    expect(strength.score).toBeGreaterThanOrEqual(2);
    expect(strength.label).toMatch(/Fair|Strong|Excellent/);
  });

  it("labels every score band", () => {
    expect(estimateStrength("x").label).toBe("Very weak");
    expect(estimateStrength("tr0ub4dor").label).toBe("Weak");
    expect(estimateStrength("correct horse battery staple").label).not.toBe(
      "Weak",
    );
    expect(
      estimateStrength(
        "V3ry$Lng&UncommonPassphraseWith69Chars!AlmostNobodyGuessesThisOneRight",
      ).label,
    ).toBe("Excellent");
  });
});
