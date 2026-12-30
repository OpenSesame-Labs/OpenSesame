import type { JsonObject } from "@opensesame/os-domain";
import { describe, expect, it, vi } from "vitest";
import { type LoopbackLoginConfig, loopbackLogin } from "./loopback.js";

const ISSUER = "http://127.0.0.1:8788";

function discovery(overrides: JsonObject = {}): Response {
  return new Response(
    JSON.stringify({
      issuer: ISSUER,
      authorization_endpoint: `${ISSUER}/auth`,
      token_endpoint: `${ISSUER}/token`,
      jwks_uri: `${ISSUER}/jwks`,
      ...overrides,
    }),
    { status: 200 },
  );
}

function idpFetch(
  overrides: JsonObject = {},
  respond?: () => Promise<Response>,
): typeof fetch {
  return vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("openid-configuration")) return discovery(overrides);
    if (url.endsWith("/token") && init?.method === "POST") {
      if (respond) return respond();
      return new Response(
        JSON.stringify({
          access_token: "at",
          token_type: "Bearer",
          expires_in: 60,
        }),
        { status: 200 },
      );
    }
    throw new Error(`unexpected ${url}`);
  });
}

function callback(url: string) {
  const params = new URL(url).searchParams;
  const redirect = params.get("redirect_uri");
  const state = params.get("state");
  if (!redirect || !state) throw new Error("missing authorize params");
  const target = new URL(redirect);
  target.searchParams.set("state", state);
  return target;
}
async function complete(target: URL) {
  target.searchParams.set("code", "abc");
  await globalThis.fetch(target.toString());
}

describe("loopbackLogin", () => {
  it("refuses a discovery redirect instead of following it", async () => {
    const redirecting = vi.fn<typeof fetch>(
      async () =>
        new Response(null, {
          status: 302,
          headers: { location: "http://169.254.169.254/latest/meta-data" },
        }),
    );
    await expect(
      loopbackLogin({
        issuer: ISSUER,
        clientId: "cli",
        fetchImpl: redirecting,
      }),
    ).rejects.toThrow(/redirected; refusing to follow/);
  });

  it("completes when the redirect carries the state it minted", async () => {
    let authUrl = "";
    const tokens = await loopbackLogin({
      issuer: ISSUER,
      clientId: "cli",
      fetchImpl: idpFetch(),
      timeoutMs: 5_000,
      openBrowser: async (url) => {
        authUrl = url;
        const redirect = callback(url);
        await complete(redirect);
      },
    });
    expect(tokens.access_token).toBe("at");
    expect(new URL(authUrl).searchParams.get("code_challenge_method")).toBe(
      "S256",
    );
  });

  it("ignores a callback from something else on the box", async () => {
    const tokens = await loopbackLogin({
      issuer: ISSUER,
      clientId: "cli",
      fetchImpl: idpFetch(),
      timeoutMs: 5_000,
      openBrowser: async (url) => {
        const redirect = callback(url);

        // A stray local process guesses at the port. It must not end the login.
        const stray = new URL(redirect.toString());
        stray.searchParams.set("code", "injected");
        stray.searchParams.set("state", "not-ours");
        const strayRes = await globalThis.fetch(stray.toString());
        expect(strayRes.status).toBe(400);

        await complete(redirect);
      },
    });
    expect(tokens.access_token).toBe("at");
  });

  it("gives up the port when the redirect never arrives", async () => {
    await expect(
      loopbackLogin({
        issuer: ISSUER,
        clientId: "cli",
        fetchImpl: idpFetch(),
        timeoutMs: 40,
        openBrowser: () => undefined,
      }),
    ).rejects.toThrow(/timed out/i);
  });

  it("refuses a discovery document it cannot attribute to the issuer", async () => {
    await expect(
      loopbackLogin({
        issuer: ISSUER,
        clientId: "cli",
        fetchImpl: idpFetch({ issuer: "https://idp.evil" }),
        openBrowser: () => undefined,
      }),
    ).rejects.toThrow(/issuer/i);

    await expect(
      loopbackLogin({
        issuer: ISSUER,
        clientId: "cli",
        fetchImpl: idpFetch({ token_endpoint: "http://idp.evil/token" }),
        openBrowser: () => undefined,
      }),
    ).rejects.toThrow(/token_endpoint/);

    await expect(
      loopbackLogin({ issuer: "http://idp.example", clientId: "cli" }),
    ).rejects.toThrow(/https/i);
  });
});

describe("loopbackLogin callback handling", () => {
  const success = async () =>
    new Response(JSON.stringify({ access_token: "at", token_type: "Bearer" }), {
      status: 200,
    });
  function login(
    openBrowser: NonNullable<LoopbackLoginConfig["openBrowser"]>,
    respond = success,
    signal?: AbortSignal,
  ) {
    const config: LoopbackLoginConfig = {
      issuer: ISSUER,
      clientId: "cli",
      fetchImpl: idpFetch({}, respond),
      timeoutMs: 5000,
      openBrowser,
    };
    if (signal) config.signal = signal;
    return loopbackLogin(config);
  }

  it("answers 404 to anything that is not the callback path", async () => {
    const tokens = await login(async (url) => {
      const target = callback(url);
      const stray = await globalThis.fetch(`${target.origin}/favicon.ico`);
      expect(stray.status).toBe(404);
      await complete(target);
    });
    expect(tokens.access_token).toBe("at");
  });

  it("rejects with the provider's error when the user refuses", async () => {
    await expect(
      login(async (url) => {
        const target = callback(url);
        target.searchParams.set("error", "access_denied");
        await globalThis.fetch(target.toString());
      }),
    ).rejects.toThrow(/access_denied/u);
  });

  it("rejects a callback that carries neither code nor error", async () => {
    await expect(
      login(async (url) => {
        await globalThis.fetch(callback(url).toString());
      }),
    ).rejects.toThrow(/invalid callback/u);
  });

  it.each([
    [
      "rejects when the token exchange is refused",
      async () => new Response(JSON.stringify({}), { status: 500 }),
      /token exchange failed: 500/u,
    ],
    [
      "refuses a malformed token response",
      async () => new Response(JSON.stringify({ access_token: "at" })),
      /response was invalid/u,
    ],
    [
      "rejects when the token endpoint cannot be reached",
      async () => {
        throw new Error("connection reset");
      },
      /connection reset/u,
    ],
  ] as const)("%s", async (_name, respond, error) => {
    await expect(
      login((url) => complete(callback(url)), respond),
    ).rejects.toThrow(error);
  });

  it("completes even when opening the browser fails", async () => {
    let opened!: (url: string) => void;
    const manualUrl = new Promise<string>((resolve) => {
      opened = resolve;
    });
    const promise = login(async (url) => {
      opened(url);
      throw new Error("no browser on this box");
    });
    // The user can still open the printed URL manually.
    await complete(callback(await manualUrl));
    await expect(promise).resolves.toMatchObject({ access_token: "at" });
  });

  it("rejects when the caller aborts", async () => {
    const controller = new AbortController();
    const promise = login(() => controller.abort(), success, controller.signal);
    await expect(promise).rejects.toThrow(/aborted/u);
  });
  it("surfaces a discovery failure with the status", async () => {
    const fetchImpl: typeof fetch = vi.fn(
      async () => new Response(JSON.stringify({}), { status: 503 }),
    );
    await expect(
      loopbackLogin({
        issuer: ISSUER,
        clientId: "cli",
        fetchImpl,
        openBrowser: () => undefined,
      }),
    ).rejects.toThrow(/discovery failed: 503/u);
  });
});
