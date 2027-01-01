import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { jwt } from "better-auth/plugins";
import { SignJWT, exportJWK, generateKeyPair } from "jose";
import { vi } from "vitest";
import type { PagePort } from "../ports.js";
import { identityConnectionDraft } from "./identity-connections-presets.js";
import { identitySessionIssuer } from "./identity-connections-session.js";
import {
  loadSettings,
  saveSettingsDurable,
  signInMethods,
} from "./settings.js";
export const email = "identity@example.com";
export const password = "correct-horse-battery-staple";
export async function betterAuthFixture() {
  const baseURL = "https://identity.example.com";
  const auth = betterAuth({
    baseURL,
    secret: "test-better-auth-secret-with-32-characters",
    database: memoryAdapter({
      user: [],
      session: [],
      account: [],
      verification: [],
      jwks: [],
    }),
    emailAndPassword: { enabled: true },
    plugins: [jwt()],
    logger: { disabled: true },
  });
  await auth.api.signUpEmail({
    body: { email, password, name: "Identity User" },
  });
  let cookie = "";
  const requests: Array<{ url: string; init: RequestInit }> = [];
  const fetchMock = vi.fn(
    async (input: string | URL | Request, init: RequestInit = {}) => {
      const url = String(input);
      requests.push({ url, init });
      const headers = new Headers(init.headers);
      if (init.credentials === "include" && cookie)
        headers.set("Cookie", cookie);
      const response = await auth.handler(
        new Request(url, { ...init, headers }),
      );
      if (init.credentials === "include") {
        const cookies = response.headers.getSetCookie();
        if (cookies.length)
          cookie = cookies.map((value) => value.split(";")[0]).join("; ");
      }
      return response;
    },
  );
  vi.stubGlobal("fetch", fetchMock);
  return { requests, fetchMock, baseURL };
}

type SupabaseFixtureOptions = {
  subject?: string;
  expired?: boolean;
  legacy?: boolean;
};
export async function supabaseFixture(options: SupabaseFixtureOptions = {}) {
  const draft = {
    ...identityConnectionDraft("supabase"),
    baseUrl: "https://project.supabase.co",
    publicKey: "sb_publishable_browser-key",
  };
  const keys = await generateKeyPair("ES256");
  const secret = new TextEncoder().encode(
    "test-supabase-legacy-secret-32-characters",
  );
  const token = await new SignJWT({ email })
    .setProtectedHeader({
      alg: options.legacy ? "HS256" : "ES256",
      kid: "test-key",
    })
    .setIssuer(identitySessionIssuer(draft))
    .setAudience("authenticated")
    .setSubject("supabase-user")
    .setExpirationTime(
      options.expired ? Math.floor(Date.now() / 1000) - 10 : "15m",
    )
    .sign(options.legacy ? secret : keys.privateKey);
  const requests: Array<{ url: string; init: RequestInit }> = [];
  const fetchMock = vi.fn(async (input: string, init: RequestInit = {}) => {
    requests.push({ url: input, init });
    if (input.endsWith("/settings"))
      return Response.json({ external: { email: true } });
    if (input.endsWith("/token?grant_type=password"))
      return Response.json({ access_token: token });
    if (input.endsWith("/user"))
      return Response.json({ id: options.subject ?? "supabase-user", email });
    if (input.endsWith("/.well-known/jwks.json"))
      return Response.json({
        keys: [
          {
            ...(await exportJWK(keys.publicKey)),
            alg: "ES256",
            kid: "test-key",
          },
        ],
      });
    if (input.endsWith("/logout?scope=local"))
      return new Response(null, { status: 204 });
    return new Response(null, { status: 404 });
  });
  vi.stubGlobal("fetch", fetchMock);
  return { draft, requests, token };
}

/** Local page and navigation history for the OIDC redirect flow. */
export function identityPage(navigation: string[], search = ""): PagePort {
  const location = Object.assign(new URL(`https://app.example.com/${search}`), {
    assign: (url: string | URL) => {
      navigation.push(String(url));
    },
    replace: () => {},
    reload: () => {},
  });
  return {
    location,
    opener: null,
    isSecureContext: true,
    visibilityState: "visible",
    replaceUrl: (href) => {
      location.href = new URL(href, location.href).href;
    },
    addEventListener: () => {},
    removeEventListener: () => {},
    open: () => null,
    close: () => {},
    onVisibilityChange: () => () => {},
    startDownload: () => {},
    submitForm: () => {},
  };
}
export function discovery(issuer: string) {
  return {
    issuer,
    authorization_endpoint: `${issuer}/authorize`,
    token_endpoint: `${issuer}/token`,
    jwks_uri: `${issuer}/jwks`,
    response_types_supported: ["code"],
    code_challenge_methods_supported: ["S256"],
  };
}

export async function oidcFixture(
  issuer: string,
  navigation: string[],
  clientId: string,
) {
  const { publicKey, privateKey } = await generateKeyPair("ES256");
  const jwk = await exportJWK(publicKey);
  type IdentityClaims = { email?: string; nonce?: string | null };
  function sign(audience: string, claims: IdentityClaims = {}) {
    return new SignJWT(claims)
      .setProtectedHeader({ alg: "ES256", kid: "key1" })
      .setIssuer(`${issuer}/`)
      .setAudience(audience)
      .setSubject("account-42")
      .setIssuedAt()
      .setExpirationTime("10m")
      .sign(privateKey);
  }
  type Exchange = { fault: "none" | "nonce" | "signature" };
  const exchange: Exchange = { fault: "none" };
  function install(email?: string) {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url) => {
        if (String(url).endsWith("openid-configuration"))
          return Response.json({ ...discovery(issuer), issuer: `${issuer}/` });
        if (String(url).endsWith("/jwks"))
          return Response.json({
            keys: [{ ...jwk, kid: "key1", alg: "ES256" }],
          });
        const nonce = new URL(navigation.at(-1) ?? "").searchParams.get(
          "nonce",
        );
        const token = await sign(clientId, {
          email,
          nonce: exchange.fault === "nonce" ? "wrong-nonce" : nonce,
        });
        const parts = token.split(".");
        const returnedToken =
          exchange.fault === "signature"
            ? `${parts[0]}.${parts[1]}.${parts[2]?.startsWith("a") ? "b" : "a"}${parts[2]?.slice(1)}`
            : token;
        return Response.json({ id_token: returnedToken });
      }),
    );
  }
  return { sign, install, exchange };
}

export const legacy = {
  providerId: "auth0",
  issuer: "https://tenant.auth0.com",
  clientId: "old-client",
  label: "Existing Auth0",
};
export const workos = {
  providerId: "workos",
  issuer: "https://workos.example",
  clientId: "other-client",
  label: "Other provider",
};

export const legacyDiscovery = () => ({
  ...discovery(legacy.issuer),
  issuer: `${legacy.issuer}/`,
});
export async function seedLegacy(first = legacy, second = workos) {
  const current = loadSettings();
  await saveSettingsDurable({
    ...current,
    signIn: { ...signInMethods(current), providers: [first, second] },
  });
}
export function legacySession(idToken: string) {
  const { issuer } = legacy;
  return {
    issuer: `${issuer}/`,
    audience: "old-client",
    upstreamId: `operator:${issuer}`,
    pairwiseSub: "account-42",
    jwksUri: `${issuer}/jwks`,
    idToken,
    expiresAt: Date.now() + 600_000,
  };
}
