import { describe, expect, it } from "vitest";
import { assessExactPayment } from "./assess.js";
import { MAINNET_CHAIN_IDS, isMainnetChainId } from "./chain-guard.js";
import { matchChallenge } from "./challenge.js";
import {
  FIXTURE_AMOUNT,
  FIXTURE_CHAIN_ID,
  FIXTURE_RECIPIENT,
  FIXTURE_TOKEN,
  fixtureChallenge,
  fixtureProfile,
} from "./fixtures.js";
import { PREALLOCATED_PURSE_RESIDUAL_RISK } from "./types.js";

describe("assessExactPayment", () => {
  it("accepts a matching exact challenge under purse authority with residual risk named", () => {
    const assessment = assessExactPayment({
      profile: fixtureProfile(),
      challenge: fixtureChallenge(),
    });

    expect(assessment.accepted).toBe(true);
    expect(assessment.productionEnabled).toBe(false);
    expect(assessment.evidenceStatus).toBe("blocked");
    expect(assessment.refusals).toEqual([]);
    expect(assessment.assumptions).toContain(PREALLOCATED_PURSE_RESIDUAL_RISK);
    expect(assessment.residualRisks).toContain(
      PREALLOCATED_PURSE_RESIDUAL_RISK,
    );
    expect(
      assessment.constraints.every((c) => c.result === "approval_only"),
    ).toBe(true);
  });

  it.each`
    verb          | reason                                     | patch                             | code
    ${"refuses"}  | ${"upto scheme (X402-07)"}                 | ${{ scheme: "upto" }}             | ${"SCHEME_UPTO_REFUSED"}
    ${"refuses"}  | ${"Permit2 extras (X402-07)"}              | ${{ extra: { permit2: true } }}   | ${"PERMIT2_REFUSED"}
    ${"refuses"}  | ${"allowance path extras"}                 | ${{ extra: { allowance: true } }} | ${"ALLOWANCE_PATH_REFUSED"}
    ${"refuses"}  | ${"implicit refill extras (X402-07)"}      | ${{ extra: { refill: true } }}    | ${"IMPLICIT_REFILL_REFUSED"}
    ${"surfaces"} | ${"challenge chain mismatch as a refusal"} | ${{ chainId: "8453" }}            | ${"CHALLENGE_CHAIN_MISMATCH"}
  `("$verb $reason", ({ patch, code }) => {
    const assessment = assessExactPayment({
      profile: fixtureProfile(),
      challenge: fixtureChallenge(patch),
    });
    expect(assessment.accepted).toBe(false);
    expect(assessment.refusals).toContain(code);
  });

  it("refuses unbounded challenge alternatives", () => {
    const assessment = assessExactPayment({
      profile: fixtureProfile({ maxChallengeAlternatives: 1 }),
      challenge: fixtureChallenge(),
      alternatives: [fixtureChallenge({ payTo: "0x01" })],
    });

    expect(assessment.accepted).toBe(false);
    expect(assessment.refusals).toContain("UNBOUNDED_CHALLENGE_ALTERNATIVES");
  });
});

describe("matchChallenge", () => {
  it("accepts an exact match on chain, token, recipient, and amount", () => {
    const result = matchChallenge(
      fixtureProfile().approved,
      fixtureChallenge(),
    );
    expect(result).toEqual({ ok: true });
  });

  const token = "0x00000000000000000000000000000000000000ff";
  const payTo = "0x00000000000000000000000000000000000000cc";
  it.each`
    reason                                | field                  | kind           | expected             | actual
    ${"wrong chainId (WAL-E11)"}          | ${"chainId"}           | ${"CHAIN"}     | ${FIXTURE_CHAIN_ID}  | ${"1"}
    ${"wrong token contract (WAL-E11)"}   | ${"asset"}             | ${"TOKEN"}     | ${FIXTURE_TOKEN}     | ${token}
    ${"wrong recipient (WAL-E11)"}        | ${"payTo"}             | ${"RECIPIENT"} | ${FIXTURE_RECIPIENT} | ${payTo}
    ${"amount drift"}                     | ${"maxAmountRequired"} | ${"AMOUNT"}    | ${FIXTURE_AMOUNT}    | ${"999"}
    ${"non-exact schemes at the matcher"} | ${"scheme"}            | ${"SCHEME"}    | ${"exact"}           | ${"upto"}
  `("rejects $reason", ({ field, kind, expected, actual }) => {
    const challenge = fixtureChallenge({ [field]: actual });
    expect(matchChallenge(fixtureProfile().approved, challenge)).toEqual({
      ok: false,
      code: `CHALLENGE_${kind}_MISMATCH`,
      expected,
      actual,
    });
  });
});

describe("chain-guard", () => {
  it("treats Ethereum and common L2s as mainnet", () => {
    expect(isMainnetChainId(1)).toBe(true);
    expect(isMainnetChainId(31337)).toBe(false);
    expect(MAINNET_CHAIN_IDS.has(31337)).toBe(false);
  });
});
