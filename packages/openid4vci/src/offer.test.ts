import { FORBIDDEN_URL_PARAMS, isJsonObject } from "@opensesame/os-domain";
import { describe, expect, it } from "vitest";
import {
  asyncRefusalOf,
  preAuthorizedGrantParameters,
  readString,
} from "./__fixtures__/harness.js";
import { Openid4vciError, type Openid4vciErrorCode } from "./errors.js";
import {
  CREDENTIAL_OFFER_SCHEME,
  type CredentialOfferInput,
  MemoryPreAuthorizedCodeStore,
  PRE_AUTHORIZED_CODE_GRANT_TYPE,
  assertOfferLinkIsClean,
  createCredentialOffer,
} from "./offer.js";

const ISSUER = "https://issuer.example.test";
const OFFER_URI = "https://issuer.example.test/offers/9f2c";

function offerInput() {
  return {
    credentialIssuer: ISSUER,
    credentialConfigurationIds: ["opensesame-holder-binding"],
    offerUri: OFFER_URI,
  };
}

function newOffer(overrides: Partial<CredentialOfferInput> = {}) {
  return createCredentialOffer({
    ...offerInput(),
    // The default an offer without an explicit Transaction Code relies on:
    // the offer resource and token endpoint are behind authentication (F10).
    // Tests that need the unprotected case call createCredentialOffer directly.
    protectedRedemption: true,
    ...overrides,
  });
}

async function expectRefusal<T>(
  run: () => T | Promise<T>,
  code: Openid4vciErrorCode,
): Promise<void> {
  const refusal = await asyncRefusalOf(async () => await run());
  expect(refusal.code).toBe(code);
}

describe("createCredentialOffer", () => {
  it("builds an offer object carrying the pre-authorized code", () => {
    const created = newOffer();
    expect(created.offer.credential_issuer).toBe(ISSUER);
    expect(created.offer.credential_configuration_ids).toEqual([
      "opensesame-holder-binding",
    ]);
    const grants = created.offer.grants;
    if (!isJsonObject(grants)) throw new Error("offer has no grants");
    expect(Object.keys(grants)).toEqual([PRE_AUTHORIZED_CODE_GRANT_TYPE]);
    expect(
      readString(
        preAuthorizedGrantParameters(created.offer),
        "pre-authorized_code",
      ),
    ).toBe(created.grant.code);
  });

  it("puts only a reference in the link — never the offer, never the code", () => {
    const created = newOffer();
    expect(created.offerLink.startsWith(CREDENTIAL_OFFER_SCHEME)).toBe(true);

    const query = created.offerLink.slice(created.offerLink.indexOf("?") + 1);
    const params = [...new URLSearchParams(query)];
    expect(params.map(([name]) => name)).toEqual(["credential_offer_uri"]);
    expect(params[0]?.[1]).toBe(OFFER_URI);

    // The by-value form is never emitted, so the code cannot ride the link.
    expect(created.offerLink).not.toContain("credential_offer=");
    expect(created.offerLink).not.toContain(created.grant.code);
    expect(created.offerLink).not.toContain(
      encodeURIComponent(created.grant.code),
    );
  });

  it("emits a link with no parameter name from the shared deny-list", () => {
    const created = newOffer();
    const query = created.offerLink.slice(created.offerLink.indexOf("?") + 1);
    for (const [name] of new URLSearchParams(query)) {
      expect(FORBIDDEN_URL_PARAMS).not.toContain(name.toLowerCase());
    }
  });

  it("mints an unguessable, distinct code per offer", () => {
    const codes = new Set(
      Array.from({ length: 32 }, () => newOffer().grant.code),
    );
    expect(codes.size).toBe(32);
    for (const code of codes) expect(code.length).toBeGreaterThanOrEqual(43);
  });

  it("carries tx_code metadata into the offer but never its value", () => {
    const created = newOffer({
      txCode: { inputMode: "numeric", length: 4, description: "Sent by SMS" },
      txCodeValue: "4821",
    });
    expect(preAuthorizedGrantParameters(created.offer).tx_code).toEqual({
      input_mode: "numeric",
      length: 4,
      description: "Sent by SMS",
    });
    expect(JSON.stringify(created.offer)).not.toContain("4821");
    expect(created.offerLink).not.toContain("4821");
    expect(created.grant.txCodeValue).toBe("4821");
  });

  it("refuses a tx_code advertised without a value, or the reverse", async () => {
    await expectRefusal(
      () => newOffer({ txCode: { length: 4 } }),
      "invalid_offer",
    );
    await expectRefusal(
      () => newOffer({ txCodeValue: "1234" }),
      "invalid_offer",
    );
  });

  // T-24: F10 — an offer by reference is a bearer unless a second factor or an
  // authenticated fetch stands in front of it.
  it("refuses an offer with neither a tx_code nor protected redemption (F10)", async () => {
    for (const input of [
      offerInput(),
      { ...offerInput(), protectedRedemption: false },
    ]) {
      await expectRefusal(
        () => createCredentialOffer(input),
        "offer_redemption_unprotected",
      );
    }
  });

  it("accepts an offer protected by a tx_code alone, with no protectedRedemption", () => {
    const created = createCredentialOffer({
      ...offerInput(),
      txCode: { length: 4 },
      txCodeValue: "4821",
    });
    // A tx_code offer needs no principal binding at the resource, so the grant
    // does not demand protected redemption.
    expect(created.grant.requiresProtectedRedemption).toBe(false);
    expect(created.grant.txCodeValue).toBe("4821");
  });

  it("carries the protected-redemption flag onto the grant and the redemption", async () => {
    const store = new MemoryPreAuthorizedCodeStore();
    const created = newOffer();
    expect(created.grant.requiresProtectedRedemption).toBe(true);
    await store.register(created.grant);
    const redeemed = await store.redeem(created.grant.code);
    expect(redeemed.requiresProtectedRedemption).toBe(true);
  });

  it("refuses a cleartext offer URI and an empty configuration list", async () => {
    await expectRefusal(
      () => newOffer({ offerUri: "http://issuer.example.test/offers/1" }),
      "invalid_offer",
    );
    await expectRefusal(
      () => newOffer({ credentialConfigurationIds: [] }),
      "invalid_offer",
    );
  });
});

describe("assertOfferLinkIsClean", () => {
  it.each(FORBIDDEN_URL_PARAMS)("refuses a link carrying ?%s=", (name) => {
    expect(() =>
      assertOfferLinkIsClean(`${CREDENTIAL_OFFER_SCHEME}?${name}=x`, []),
    ).toThrow(Openid4vciError);
  });

  for (const [title, query, secrets] of [
    [
      "refuses a secret hidden in the fragment",
      "credential_offer_uri=https%3A%2F%2Fa.test%2Fo#access_token=x",
      [],
    ],
    [
      "refuses a secret under a name nobody thought to deny",
      "handoff=s3cret-value",
      ["s3cret-value"],
    ],
    [
      "refuses a percent-encoded secret",
      "handoff=" + encodeURIComponent("a/b+c"),
      ["a/b+c"],
    ],
  ] as const) {
    it(title, () =>
      expect(() =>
        assertOfferLinkIsClean(CREDENTIAL_OFFER_SCHEME + "?" + query, [
          ...secrets,
        ]),
      ).toThrow(Openid4vciError),
    );
  }
});

async function registered(overrides: Partial<CredentialOfferInput> = {}) {
  const store = new MemoryPreAuthorizedCodeStore();
  const { grant } = newOffer(overrides);
  await store.register(grant);
  return { store, code: grant.code };
}
async function expiredGrant() {
  const now = new Date("2026-01-01T00:00:00Z");
  return {
    ...(await registered({ now, ttlSeconds: 60 })),
    later: new Date(now.getTime() + 61_000),
  };
}

describe("MemoryPreAuthorizedCodeStore", () => {
  it("redeems a code exactly once", async () => {
    const { store, code } = await registered();

    const redeemed = await store.redeem(code);
    expect(redeemed.credentialConfigurationIds).toEqual([
      "opensesame-holder-binding",
    ]);
    await expectRefusal(
      () => store.redeem(code),
      "pre_authorized_code_rejected",
    );
  });

  it("refuses an expired code", async () => {
    const { store, code, later } = await expiredGrant();
    await expectRefusal(
      () => store.redeem(code, undefined, later),
      "pre_authorized_code_rejected",
    );
  });

  it("refuses an unknown code identically to an expired one — no oracle", async () => {
    const { store, code, later } = await expiredGrant();

    const expired = await asyncRefusalOf(() =>
      store.redeem(code, undefined, later),
    );
    const unknown = await asyncRefusalOf(() =>
      store.redeem("never-minted", undefined, later),
    );

    expect(expired.code).toBe(unknown.code);
    expect(expired.message).toBe(unknown.message);
    expect(expired.wireError).toBe(unknown.wireError);
  });

  it("burns the code on a wrong transaction code, so four digits cannot be guessed", async () => {
    const { store, code } = await registered({
      txCode: { length: 4 },
      txCodeValue: "4821",
    });

    await expectRefusal(
      () => store.redeem(code, "0000"),
      "pre_authorized_code_rejected",
    );
    await expectRefusal(
      () => store.redeem(code, "4821"),
      "pre_authorized_code_rejected",
    );
  });

  it("refuses a transaction code that was never demanded", async () => {
    const { store, code } = await registered();
    await expectRefusal(
      () => store.redeem(code, "4821"),
      "pre_authorized_code_rejected",
    );
  });

  it("stays bounded, and refuses to register rather than evict a live grant", async () => {
    const store = new MemoryPreAuthorizedCodeStore(2);
    const first = newOffer();
    const second = newOffer();
    await store.register(first.grant);
    await store.register(second.grant);
    expect(store.size).toBe(2);

    await expectRefusal(
      () => store.register(newOffer().grant),
      "invalid_offer",
    );
    // Both outstanding grants survived the pressure.
    await expect(store.redeem(first.grant.code)).resolves.toBeDefined();
    await expect(store.redeem(second.grant.code)).resolves.toBeDefined();
  });
});
