/**
 * Frozen synthetic contract with crates/sealed-store (ADR 0139, ADR 0174).
 * Never regenerate to make a test pass. To replace deliberately:
 * EMIT_PRODUCE_VECTORS=1 npm run test -w @opensesame/vault-core -- produce-vectors.emit
 */
import { writeFileSync } from "node:fs";
import { describe, it } from "vitest";
import { type CharacterRules, DEFAULT_RULES } from "./account.js";
import { deriveCharacters } from "./derive.js";
import { splitAtPepper } from "./pepper-position.js";

// Fixed synthetic roots. The first encodes bytes 0..31.
const first = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=";
const other = "H8DxEGDhP0xZ7sB5RnFfXTq3KkYj4m0hQ1y2z3A4B5c=";

const lettersAndNumbers = { symbols: false, avoidAmbiguous: false };
const digitsOnly = { lower: false, upper: false, symbols: false, length: 12 };
const floors = (minDigits: number, minSymbols: number, length: number) => ({
  minDigits,
  minSymbols,
  length,
});

type Overrides = Partial<CharacterRules>;
function derive(name: string, root: string, counter = 0, over: Overrides = {}) {
  const rules = { ...DEFAULT_RULES, ...over };
  const password = deriveCharacters(root, counter, rules);
  return { name, root, counter, rules, password };
}

function positions(password: string) {
  const expressions = [
    "",
    ..."end 0 3 10 99 -1 -3 -10 -99".split(" "),
    ..."2:5 :4 -3: [2:5]".split(" "),
    " 2 : 5 ",
    ...": -4:-1 5:2 3:3 8:99 -99:2".split(" "),
    ..."middle 1:2:3 1.5 +2".split(" "),
  ];
  const cases = expressions.map((expression) => ({
    expression,
    ...splitAtPepper(password, expression),
  }));
  return { password, cases };
}

describe.skipIf(process.env.EMIT_PRODUCE_VECTORS !== "1")(
  "emit the produce vectors",
  () => {
    it("writes spec/conformance/produce-vectors.json", () => {
      const fixture = {
        about:
          "Golden vectors for producing a password (ADR 0174): the algorithmic generator and where a pepper goes. Read by packages/vault-core and crates/sealed-store. Synthetic data. Never regenerate to make a test pass.",
        derived: [
          derive("the defaults", first),
          derive("the next counter", first, 1),
          derive("another root", other),
          derive("the largest counter", first, 0xffffffff),
          derive("letters and numbers only", first, 3, lettersAndNumbers),
          derive("digits only", first, 0, digitsOnly),
          derive("floors for numbers and symbols", first, 0, floors(6, 5, 16)),
          derive("floors that lengthen it", first, 0, floors(10, 10, 8)),
          derive("the shortest and the longest", other, 7, { length: 8 }),
          derive("sixty-four long, ambiguous allowed", other, 7, {
            length: 64,
            avoidAmbiguous: false,
          }),
          derive("past the cap", other, 0, { length: 400 }),
        ],
        positions: positions("abcdefghij"),
      };
      const path = "../../../spec/conformance/produce-vectors.json";
      const json = JSON.stringify(fixture, null, 2);
      writeFileSync(new URL(path, import.meta.url), `${json}\n`);
    });
  },
);
