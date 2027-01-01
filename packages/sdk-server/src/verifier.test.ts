import { Hono } from "hono";
import { SignJWT } from "jose";
import { describe, expect, it } from "vitest";
import { type OpenSesameAuthVariables, openSesameAuth } from "./hono.js";
import {
  type OpenSesameVerifierConfig,
  assertDiscoveredJwksUri,
  createOpenSesameVerifier,
} from "./verifier.js";
import { AUDIENCE, ISSUER, mintKeys } from "./verifier-test-support.js";

const accessHeader = { alg: "RS256", kid: "test-1", typ: "at+jwt" };
type AccessClaims = { scope?: string; token_use?: "access" };
function accessToken(
  payload: AccessClaims,
  subject = "x",
  audience = AUDIENCE,
  issuer = ISSUER,
) {
  return new SignJWT(payload)
    .setProtectedHeader({ ...accessHeader })
    .setIssuer(issuer)
    .setAudience(audience)
    .setSubject(subject);
}

async function localVerifier(
  options: Pick<
    OpenSesameVerifierConfig,
    "algorithms" | "requiredScopes" | "requireAccessTokenTypeHeader"
  > = {},
) {
  const { privateKey, jwks } = await mintKeys();
  const verifier = createOpenSesameVerifier({
    issuer: ISSUER,
    audience: AUDIENCE,
    jwks,
    ...options,
  });
  return { privateKey, verifier };
}

describe("createOpenSesameVerifier", () => {
  it("verifies access token against local JWKS", async () => {
    const { privateKey, verifier } = await localVerifier();

    const token = await accessToken(
      {
        scope: "openid profile",
        token_use: "access",
      },
      "pairwise-alpha-sub",
    )
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(privateKey);

    const identity = await verifier.verifyAccessToken(token);
    expect(identity.sub).toBe("pairwise-alpha-sub");
    expect(identity.iss).toBe(ISSUER);
    expect(identity.scope).toContain("openid");
  });

  it("rejects wrong audience", async () => {
    const { privateKey, verifier } = await localVerifier();
    const token = await accessToken({}, "x", "rp-beta")
      .setExpirationTime("5m")
      .sign(privateKey);

    await expect(verifier.verifyAccessToken(token)).rejects.toThrow();
  });

  it("rejects a token that never expires", async () => {
    const { privateKey, verifier } = await localVerifier();
    const token = await accessToken({ scope: "openid" })
      .setIssuedAt()
      .sign(privateKey);

    await expect(verifier.verifyAccessToken(token)).rejects.toThrow(/exp/i);
  });

  it("rejects a signature algorithm it does not accept", async () => {
    const { privateKey, verifier } = await localVerifier({
      algorithms: ["ES256"],
    });
    const token = await accessToken({ scope: "openid" })
      .setExpirationTime("5m")
      .sign(privateKey);

    await expect(verifier.verifyAccessToken(token)).rejects.toThrow();
  });

  it("refuses to take keys or an issuer over cleartext", async () => {
    const { jwks } = await mintKeys();
    expect(() =>
      createOpenSesameVerifier({
        issuer: "http://idp.example",
        audience: AUDIENCE,
        jwks,
      }),
    ).toThrow(/https/i);
    expect(() =>
      createOpenSesameVerifier({
        issuer: "https://idp.example",
        audience: AUDIENCE,
        jwksUri: "http://idp.example/jwks",
      }),
    ).toThrow(/https/i);
    // Loopback stays usable for local development.
    expect(() =>
      createOpenSesameVerifier({ issuer: ISSUER, audience: AUDIENCE, jwks }),
    ).not.toThrow();
  });

  it("takes the key set from the issuer's own metadata", async () => {
    const { privateKey, jwks } = await mintKeys();
    const asked: string[] = [];
    const respond = (url: string) =>
      Response.json(
        url.endsWith("/.well-known/openid-configuration")
          ? { issuer: ISSUER, jwks_uri: `${ISSUER}/oidc/keys` }
          : jwks,
      );
    const verifier = createOpenSesameVerifier({
      issuer: ISSUER,
      audience: AUDIENCE,
      fetchImpl: async (input) => {
        const url = String(input);
        asked.push(url);
        return respond(url);
      },
    });
    const token = await accessToken({ token_use: "access" }, "sub-1")
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(privateKey);
    // jose fetches the JWKS itself with the global fetch, so make that fetch
    // deterministic instead of depending on a live service on 127.0.0.1:8788.
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (input) => respond(String(input));
    try {
      await verifier.verifyAccessToken(token);
    } finally {
      globalThis.fetch = originalFetch;
    }
    expect(asked[0]).toBe(`${ISSUER}/.well-known/openid-configuration`);
    expect(asked.some((u) => u.endsWith("/jwks"))).toBe(false);
  });

  it("refuses a remote issuer that points the key fetch at this network", async () => {
    // A resource server verifying tokens from a remote issuer will fetch whatever
    // URI that issuer's metadata names. Cleartext-on-loopback is the right
    // affordance for a value an operator configured and the wrong one for a value
    // a remote party supplies.
    for (const jwks_uri of [
      "http://127.0.0.1:9200/jwks",
      "https://127.0.0.1/jwks",
      "https://localhost/jwks",
      "https://10.1.2.3/jwks",
      "https://169.254.169.254/latest/meta-data/",
      "https://172.20.0.5/jwks",
      "https://192.168.1.1/jwks",
      "https://100.64.0.1/jwks",
      "https://198.18.0.1/jwks",
      "https://192.0.0.1/jwks",
      "https://localhost./jwks",
      "https://[fd00::1]/jwks",
      "https://[fec0::1]/jwks",
      "https://[::ffff:127.0.0.1]/jwks",
      "https://[::ffff:7f00:1]/jwks",
      "https://[::ffff:100.64.0.1]/jwks",
      "https://vault.internal/jwks",
    ]) {
      const verifier = createOpenSesameVerifier({
        issuer: "https://remote.example",
        audience: AUDIENCE,
        fetchImpl: async () =>
          Response.json({ issuer: "https://remote.example", jwks_uri }),
      });
      await expect(verifier.verifyAccessToken("a.b.c")).rejects.toThrow(
        /private or loopback host|must use https/u,
      );
    }
  });

  it("still lets a remote issuer name a key set on another public host", async () => {
    // Plenty of real issuers publish their keys on a different hostname. Only
    // private space is refused, not a different origin.
    expect(
      assertDiscoveredJwksUri(
        "https://keys.cdn.example/jwks",
        new URL("https://remote.example"),
      ).href,
    ).toBe("https://keys.cdn.example/jwks");

    // A loopback issuer is the local development pair: both ends are this machine.
    expect(
      assertDiscoveredJwksUri(
        "http://127.0.0.1:9200/jwks",
        new URL("http://127.0.0.1:8788"),
      ).href,
    ).toBe("http://127.0.0.1:9200/jwks");
  });

  it("refuses a discovery document that names another issuer", async () => {
    const verifier = createOpenSesameVerifier({
      issuer: ISSUER,
      audience: AUDIENCE,
      fetchImpl: async () =>
        Response.json({
          issuer: "https://elsewhere.example",
          jwks_uri: "https://elsewhere.example/keys",
        }),
    });
    await expect(verifier.verifyAccessToken("x.y.z")).rejects.toThrow(
      /does not name the configured issuer/,
    );
  });

  it("refuses a key set the issuer publishes over cleartext", async () => {
    const verifier = createOpenSesameVerifier({
      issuer: "https://idp.example",
      audience: AUDIENCE,
      fetchImpl: async () =>
        Response.json({
          issuer: "https://idp.example",
          jwks_uri: "http://idp.example/keys",
        }),
    });
    await expect(verifier.verifyAccessToken("x.y.z")).rejects.toThrow(/https/i);
  });

  it("falls back to {issuer}/jwks when there is no metadata to read", async () => {
    const asked: string[] = [];
    const verifier = createOpenSesameVerifier({
      issuer: ISSUER,
      audience: AUDIENCE,
      fetchImpl: async (input) => {
        asked.push(String(input));
        return new Response("not found", { status: 404 });
      },
    });
    await verifier.verifyAccessToken("x.y.z").catch(() => undefined);
    expect(asked[0]).toBe(`${ISSUER}/.well-known/openid-configuration`);
  });

  it("refuses a JWKS fetch that redirects", async () => {
    const { privateKey } = await mintKeys();
    let jwksRedirect: RequestRedirect | undefined;
    const verifier = createOpenSesameVerifier({
      issuer: "https://remote.example",
      audience: AUDIENCE,
      fetchImpl: async (input, init) => {
        if (String(input).endsWith("/.well-known/openid-configuration"))
          return Response.json({
            issuer: "https://remote.example",
            jwks_uri: "https://remote.example/jwks",
          });
        jwksRedirect = init?.redirect;
        return new Response(null, {
          status: 302,
          headers: { location: "http://169.254.169.254/latest/meta-data" },
        });
      },
    });
    const token = await accessToken({}, "x", AUDIENCE, "https://remote.example")
      .setExpirationTime("5m")
      .sign(privateKey);
    await expect(verifier.verifyAccessToken(token)).rejects.toThrow(
      /redirect/i,
    );
    expect(jwksRedirect).toBe("manual");
  });

  it("requires the RFC 9068 type header by default", async () => {
    const { privateKey, verifier } = await localVerifier();
    const plain = new SignJWT({ scope: "openid" })
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setSubject("x")
      .setExpirationTime("5m");
    await expect(
      verifier.verifyAccessToken(
        await plain
          .setProtectedHeader({ alg: "RS256", kid: "test-1" })
          .sign(privateKey),
      ),
    ).rejects.toThrow(/9068/);
    const typed = await accessToken({ scope: "openid" })
      .setExpirationTime("5m")
      .sign(privateKey);
    await expect(verifier.verifyAccessToken(typed)).resolves.toMatchObject({
      sub: "x",
    });
  });

  it("can opt out for a legacy issuer that omits the type header", async () => {
    const { privateKey, verifier } = await localVerifier({
      requireAccessTokenTypeHeader: false,
    });
    const token = await new SignJWT({
      scope: "openid",
      token_use: "access",
    })
      .setProtectedHeader({ alg: "RS256", kid: "test-1" })
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setSubject("x")
      .setExpirationTime("5m")
      .sign(privateKey);
    await expect(verifier.verifyAccessToken(token)).resolves.toMatchObject({
      sub: "x",
    });
  });

  it("enforces required scopes", async () => {
    const { privateKey, verifier } = await localVerifier({
      requiredScopes: ["admin"],
    });
    const token = await accessToken({ scope: "openid" })
      .setExpirationTime("5m")
      .sign(privateKey);

    await expect(verifier.verifyAccessToken(token)).rejects.toThrow(/scopes/i);
  });
});

async function authApp(path = "/me", requiredScopes?: string[]) {
  const { privateKey, verifier } = await localVerifier(
    requiredScopes ? { requiredScopes } : {},
  );
  const app = new Hono<{ Variables: OpenSesameAuthVariables }>();
  app.use(path, openSesameAuth({ verifier }));
  if (path === "/me")
    app.get(path, (c) => c.json({ sub: c.get("identity").sub }));
  const url = `http://localhost${path}`;
  async function authorized() {
    const token = await accessToken({ scope: "openid" }, "pairwise-alpha-sub")
      .setExpirationTime("5m")
      .sign(privateKey);
    return app.request(url, { headers: { authorization: `Bearer ${token}` } });
  }
  return { app, url, authorized };
}

describe("openSesameAuth hono middleware", () => {
  it("sets identity on success and 401 on missing token", async () => {
    const { app, url, authorized } = await authApp();

    const missing = await app.request(url);
    expect(missing.status).toBe(401);

    const ok = await authorized();
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ sub: "pairwise-alpha-sub" });
  });

  it("challenges without describing why the token failed", async () => {
    const { app, url } = await authApp();

    const res = await app.request(url, {
      headers: { authorization: "Bearer not.a.token" },
    });
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toContain("Bearer");
    expect(await res.json()).toEqual({
      error: "invalid_token",
      error_description: "The access token is not valid",
    });
  });

  it("does not report a handler's own failure as an invalid token", async () => {
    const { app, authorized } = await authApp("/boom");
    app.get("/boom", () => {
      throw new Error("connection string leaked here");
    });
    app.onError((_e, c) => c.json({ error: "internal" }, 500));

    const res = await authorized();
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain("connection string leaked here");
  });

  it("maps AuthorizationError to 403 with the coded JSON body", async () => {
    const { authorized } = await authApp("/me", ["admin"]);
    const res = await authorized();
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({
      error: "insufficient_scope",
      error_description: "Token missing required scopes",
    });
  });
});
