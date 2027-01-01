import { SignJWT, exportJWK, generateKeyPair } from "jose";
import { vi } from "vitest";
import { orgAssertionSeams } from "../routes/org-assertion.js";
import type { App } from "./control-plane-fixture.js";
import { auth } from "./organization-tenant-fixture.js";

export { provisional as guest } from "./organization-tenant-fixture.js";

/** Shared fixtures for the id_token link suites. */

export const ISSUER = "http://127.0.0.1:9090";

export async function stubIssuer() {
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const jwk = await exportJWK(publicKey);
  jwk.kid = "claim-1";
  jwk.alg = "RS256";
  jwk.use = "sig";
  const jwks = { keys: [jwk] };
  orgAssertionSeams.discoverJwksUri = async () => `${ISSUER}/jwks`;
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.resolve(Response.json(jwks))),
  );
  return (
    subject: string,
    { issuer = ISSUER, audience = "origin:http://127.0.0.1:8788" } = {},
  ) =>
    new SignJWT({})
      .setProtectedHeader({ alg: "RS256", kid: "claim-1" })
      .setIssuer(issuer)
      .setAudience(audience)
      .setSubject(subject)
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(privateKey);
}

export function link(
  app: App,
  bearer: string,
  idToken: string,
  cookie?: string,
) {
  const headers = { ...auth(bearer), "content-type": "application/json" };
  return app.request("/v1/principals/link-identities", {
    method: "POST",
    headers: cookie ? { ...headers, cookie } : headers,
    body: JSON.stringify({ idToken }),
  });
}

export function readMe(app: App, bearer: string) {
  return app.request("/v1/principals/me", { headers: auth(bearer) });
}
