import { type BoundaryValue, overlapCast } from "@opensesame/os-domain";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createOpenSesame } from "./client.js";
import { BrowserOriginError } from "./origin.js";
import { createPkcePair } from "./pkce.js";
import { opened } from "./test/at-rest-key.js";
import {
  type TestSigningKey,
  createTestSigningKey,
  mintTestIdToken,
} from "./test/jwt-fixtures.js";
import { SdkFixtureStorage } from "./test/storage-fixture.js";
import type { Session } from "./types.js";

const ISSUER = "http://127.0.0.1:8788";
const PAGE = "http://127.0.0.1:5174";
const ORIGIN_CLIENT = `origin:${PAGE}`;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const callback = `${PAGE}/opensesame/callback`;
const responseUrl = `${callback}?code=abc&state=st`;

function originClient({
  storage = new SdkFixtureStorage(ISSUER, ORIGIN_CLIENT),
  href = `${PAGE}/`,
  assign = () => undefined,
  token,
  jwks,
}: {
  storage?: SdkFixtureStorage;
  href?: string;
  assign?: (url: string) => void;
  token?: {
    access_token: string;
    token_type: string;
    refresh_token?: string;
    id_token?: string;
    expires_in?: number;
  };
  jwks?: TestSigningKey["jwks"];
} = {}) {
  const fetchImpl = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("openid-configuration"))
        return new Response(
          JSON.stringify({
            issuer: ISSUER,
            authorization_endpoint: `${ISSUER}/auth`,
            token_endpoint: `${ISSUER}/token`,
            jwks_uri: `${ISSUER}/jwks`,
          }),
        );
      if (jwks && url.endsWith("/jwks"))
        return new Response(JSON.stringify(jwks));
      if (token && url.endsWith("/token") && init?.method === "POST")
        return new Response(JSON.stringify(token));
      throw new Error(`unexpected ${url}`);
    },
  );
  return createOpenSesame({
    issuer: ISSUER,
    storage,
    fetchImpl: overlapCast(fetchImpl),
    windowLocation: { href, assign, replace: () => undefined },
  });
}

function callbackStorage(
  pkce: Pick<Awaited<ReturnType<typeof createPkcePair>>, "codeVerifier">,
) {
  const storage = new SdkFixtureStorage(ISSUER, ORIGIN_CLIENT);
  storage.setItem(
    "opensesame:pkce",
    JSON.stringify({
      issuer: ISSUER,
      redirectUri: callback,
      createdAt: Date.now(),
      ...pkce,
      state: "st",
      nonce: "nn",
    }),
  );
  return storage;
}

describe("zero-config origin mode", () => {
  it("derives origin client id, callback, and openid-only scope", async () => {
    const assigned: string[] = [];
    const sesame = originClient({ assign: (url) => assigned.push(url) });
    await sesame.signIn();
    const url = new URL(overlapCast(assigned[0]));
    expect(url.searchParams.get("client_id")).toBe(ORIGIN_CLIENT);
    expect(url.searchParams.get("scope")).toBe("openid");
    expect(url.searchParams.get("redirect_uri")).toBe(
      `${PAGE}/opensesame/callback`,
    );
  });

  it("stores a safe returnTo and rejects protocol-relative tricks", async () => {
    const sesame = originClient();
    await sesame.signIn({ returnTo: "/dashboard" });
    expect(sesame.getReturnTo()).toBe("/dashboard");
    await expect(sesame.signIn({ returnTo: "//evil.com" })).rejects.toThrow(
      BrowserOriginError,
    );
    await expect(sesame.signIn({ returnTo: "/\t/evil.com" })).rejects.toThrow(
      BrowserOriginError,
    );
  });

  it("never hands back a stored returnTo that is not a same-origin path", () => {
    const storage = new SdkFixtureStorage(ISSUER, ORIGIN_CLIENT);
    storage.setItem("opensesame:returnTo", "/\t/evil.com");
    const sesame = createOpenSesame({
      issuer: ISSUER,
      storage,
      windowLocation: {
        href: `${PAGE}/`,
        assign: () => undefined,
        replace: () => undefined,
      },
    });
    expect(sesame.getReturnTo()).toBeNull();
  });

  it("validates the ID token, strips refresh tokens from storage, and scrubs the URL", async () => {
    const keys = await createTestSigningKey();
    const storage = callbackStorage(await createPkcePair());
    const idToken = await mintTestIdToken(keys, {
      sub: "pairwise-origin",
      nonce: "nn",
      iss: ISSUER,
      aud: ORIGIN_CLIENT,
    });
    const replaced: string[] = [];
    vi.stubGlobal("history", {
      state: null,
      replaceState: (_s: BoundaryValue, _t: string, url: string) => {
        replaced.push(url);
      },
    });

    const sesame = originClient({
      storage,
      href: responseUrl,
      jwks: keys.jwks,
      token: {
        access_token: "at",
        refresh_token: "rt-must-not-persist",
        id_token: idToken,
        token_type: "Bearer",
        expires_in: 60,
      },
    });
    const session = await sesame.handleRedirectCallback();
    expect(session.sub).toBe("pairwise-origin");
    expect(session.refreshToken).toBe("rt-must-not-persist");
    const stored: Session = overlapCast(
      JSON.parse(
        (await opened(
          storage,
          "opensesame:session",
          JSON.stringify(["sdk-browser", ISSUER, ORIGIN_CLIENT]),
        )) ?? "{}",
      ),
    );
    expect(stored.refreshToken).toBeUndefined();
    expect(stored.raw?.refresh_token).toBeUndefined();
    expect(replaced.some((u) => u.includes("code="))).toBe(false);
    expect(replaced.some((u) => u.includes("/opensesame/callback"))).toBe(true);
  });

  it("refuses an origin-mode token response without an id_token", async () => {
    const sesame = originClient({
      storage: callbackStorage({ codeVerifier: "cv" }),
      href: callback,
      token: { access_token: "at", token_type: "Bearer" },
    });
    await expect(sesame.handleRedirectCallback(responseUrl)).rejects.toThrow(
      /id_token/,
    );
  });

  it("R13: a reloaded client restores the session and signOut clears it", async () => {
    const storage = new SdkFixtureStorage(ISSUER, ORIGIN_CLIENT);
    storage.setItem(
      "opensesame:session",
      JSON.stringify({
        accessToken: "at",
        idToken: "id",
        sub: "pairwise-origin",
        anonymous: false,
        expiresAt: Date.now() + 60_000,
        raw: { access_token: "at", token_type: "Bearer" },
      }),
    );
    const makeClient = () => originClient({ storage });
    expect((await makeClient().getSession())?.sub).toBe("pairwise-origin");
    await makeClient().signOut();
    expect(await makeClient().getSession()).toBeNull();
    expect(storage.getItem("opensesame:session")).toBeNull();
  });
});
