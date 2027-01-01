import { assertNoSecretFields } from "@opensesame/testing";
import { SignJWT, exportJWK, generateKeyPair } from "jose";
import { describe, expect, it } from "vitest";
import {
  type IssueServiceAssertionInput,
  issueServiceAgentIdentityAssertion,
  peekAssertionTyp,
  verifyServiceAgentIdentityAssertion,
} from "./assertion.js";
import { PROVIDER_ID_JAG_TYP, SERVICE_ASSERTION_TYP } from "./constants.js";
import { AgentAuthError } from "./errors.js";

const local = "http://127.0.0.1:8788";
const issuer = "https://issuer.example";
const api = "https://api.example";

async function assertionFixture(origin = issuer, extractable = true) {
  const { privateKey, publicKey } = await generateKeyPair("ES256", {
    extractable,
  });
  const profile = { issuer: origin, audience: origin };
  const verify = (jwt: string, resource?: string) => {
    const options: Parameters<typeof verifyServiceAgentIdentityAssertion>[1] = {
      ...profile,
      getKey: async () => publicKey,
    };
    if (resource !== undefined) options.resource = resource;
    return verifyServiceAgentIdentityAssertion(jwt, options);
  };
  async function issue(
    overrides: Partial<
      Pick<IssueServiceAssertionInput, "resource" | "registrationId" | "scopes">
    > = {},
  ) {
    const publicJwk = extractable ? await exportJWK(publicKey) : {};
    return issueServiceAgentIdentityAssertion(
      { privateKey, publicJwk, kid: "k1", alg: "ES256" },
      {
        ...profile,
        registrationId: "areg_abc",
        claimed: false,
        assertionVersion: 1,
        scopes: ["resource:read"],
        expiresAt: new Date(Date.now() + 60_000),
        ...overrides,
      },
    );
  }
  const providerGrant = (claims: { sub: string; os_reg?: string }) =>
    new SignJWT(claims)
      .setProtectedHeader({ alg: "ES256", typ: PROVIDER_ID_JAG_TYP })
      .setIssuer(origin)
      .setAudience(origin)
      .setExpirationTime("5m")
      .sign(privateKey);
  return { privateKey, issue, verify, providerGrant };
}

describe("service agent identity assertion", () => {
  it.each(["", "not-a-jwt", "bnVsbA.e30.signature", "W10.e30.signature"])(
    "rejects malformed headers before resolving a verification key: %s",
    async (jwt) => {
      let keyRequested = false;
      await expect(
        verifyServiceAgentIdentityAssertion(jwt, {
          issuer: "https://issuer.example",
          audience: "https://issuer.example",
          getKey: async () => {
            keyRequested = true;
            throw new Error("unexpected key lookup");
          },
        }),
      ).rejects.toBeInstanceOf(AgentAuthError);
      expect(keyRequested).toBe(false);
      expect(peekAssertionTyp(jwt)).toBeUndefined();
    },
  );

  it("round-trips os-sia+jwt and rejects an ID-JAG", async () => {
    const { issue, verify, providerGrant } = await assertionFixture(local);
    const issued = await issue();
    expect(peekAssertionTyp(issued.jwt)).toBe(SERVICE_ASSERTION_TYP);
    const verified = await verify(issued.jwt);
    expect(verified.sub).toBe("areg_abc");
    expect(verified.os_claimed).toBe(false);
    const idJag = await providerGrant({ sub: "areg_abc" });
    await expect(verify(idJag)).rejects.toBeInstanceOf(AgentAuthError);
  });

  it("requires the assertion to name the resource the exchange asks for", async () => {
    const { issue, verify } = await assertionFixture();
    const withResource = await issue({ resource: api });
    await expect(verify(withResource.jwt, api)).resolves.toMatchObject({
      resource: api,
    });
    await expect(
      verify(withResource.jwt, "https://other.example"),
    ).rejects.toBeInstanceOf(AgentAuthError);
    // A missing claim cannot satisfy a pinned resource.
    const withoutResource = await issue();
    await expect(verify(withoutResource.jwt, api)).rejects.toBeInstanceOf(
      AgentAuthError,
    );
    // The metadata advertises the same resource with a trailing slash.
    await expect(
      verify(withResource.jwt, "https://api.example/"),
    ).resolves.toMatchObject({ resource: api });
  });

  it.each([
    ["https://api.example///", "https://api.example/", true],
    ["///", "/", true],
    ["", "/", true],
    ["https://api.example/a/b", "https://api.example/ab", false],
    [
      "https://api.example/",
      `https://api.example/${"/".repeat(100_000)}x`,
      false,
    ],
    [
      `https://api.example/${"/".repeat(100_000)}x`,
      "https://api.example/",
      false,
    ],
  ])(
    "compares resource suffixes without backtracking (case %#)",
    async (resource, expectedResource, matches) => {
      const { issue, verify } = await assertionFixture(issuer, false);
      const issued = await issue({ resource, scopes: [] });
      const started = performance.now();
      const verified = verify(issued.jwt, expectedResource);
      if (matches) await expect(verified).resolves.toMatchObject({ resource });
      else await expect(verified).rejects.toBeInstanceOf(AgentAuthError);
      // A reverse scan finishes well below this generous bound; quadratic
      // retries over the attacker-controlled slash run take several seconds.
      expect(performance.now() - started).toBeLessThan(1_000);
    },
  );

  it("requires exp, iat and jti rather than accepting a non-expiring assertion", async () => {
    const { privateKey, verify } = await assertionFixture();
    const now = Math.floor(Date.now() / 1000);
    const token = await new SignJWT({
      iss: "https://issuer.example",
      aud: "https://issuer.example",
      sub: "areg_abc",
      jti: "jti-1",
      iat: now,
      os_reg: "areg_abc",
      os_claimed: false,
      os_av: 1,
      scope: "resource:read",
    })
      .setProtectedHeader({ alg: "ES256", typ: SERVICE_ASSERTION_TYP })
      .sign(privateKey);
    await expect(verify(token)).rejects.toBeInstanceOf(AgentAuthError);
  });
});

describe("PACT — service assertion profile", () => {
  it("contract: issued assertions are typed os-sia+jwt and never carry a refresh token", async () => {
    const { issue } = await assertionFixture(local);
    const issued = await issue({ registrationId: "areg_pact" });
    expect(peekAssertionTyp(issued.jwt)).toBe(SERVICE_ASSERTION_TYP);
    assertNoSecretFields({
      jti: issued.jti,
      sub: issued.claims.sub,
      typ: SERVICE_ASSERTION_TYP,
    });
  });

  it("adversarial: a provider ID-JAG is not a service assertion", async () => {
    const { verify, providerGrant } = await assertionFixture(local);
    const idJag = await providerGrant({
      sub: "areg_pact",
      os_reg: "areg_pact",
    });
    await expect(verify(idJag)).rejects.toBeInstanceOf(AgentAuthError);
  });
});
