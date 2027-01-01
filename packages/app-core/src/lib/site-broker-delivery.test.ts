import { afterEach, describe, expect, it, vi } from "vitest";
import { configureHost } from "../host.js";
import { createTestHost } from "../test-host.js";
import {
  brokerAuthorizeUrl,
  deliverToRp,
  scriptTagSrc,
  staticSiteExplicitSnippet,
  staticSiteSnippet,
} from "./site-broker.js";
import { releasedScope } from "./site-broker-records.js";

const siteOrigin = "http://localhost:5173";

describe("deliverToRp fallbacks", () => {
  const successMessage = {
    type: "opensesame:signin" as const,
    state: "s",
    id_token: "t",
    issuer: "https://shoo.dev",
    audience: "origin:https://pages.example",
    jwks_uri: "https://shoo.dev/.well-known/jwks.json",
    expires_at: "2026-08-16T12:00:00.000Z",
  };

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("skips window.close when asked not to", () => {
    const postMessage = vi.fn();
    const close = vi.fn();
    vi.stubGlobal("window", {
      opener: { closed: false, postMessage },
      close,
    });
    const via = deliverToRp(successMessage, siteOrigin, {
      close: false,
    });
    expect(via).toBe("postMessage");
    expect(close).not.toHaveBeenCalled();
  });

  it("retries postMessage when reading the opener throws", () => {
    const postMessage = vi.fn();
    let reads = 0;
    const opener = {
      postMessage,
      get closed(): boolean {
        reads += 1;
        if (reads === 1) throw new Error("cross-origin");
        return false;
      },
    };
    vi.stubGlobal("window", { opener, close: vi.fn() });
    const via = deliverToRp(successMessage, siteOrigin);
    expect(via).toBe("postMessage");
    expect(postMessage).toHaveBeenCalledOnce();
  });

  it("never falls back to a token-bearing fragment even on the same origin", () => {
    const assign = vi.fn();
    vi.stubGlobal("window", { opener: null, close: vi.fn() });
    vi.stubGlobal("location", { assign });

    const via = deliverToRp(successMessage, siteOrigin, {
      redirectUri: "http://localhost:5173/callback",
    });

    expect(via).toBe("none");
    expect(assign).not.toHaveBeenCalled();
  });

  it.each([
    [
      "refuses a fragment redirect to a different origin",
      "https://evil.example/callback",
    ],
    ["refuses an unparseable redirect URI", "::nope::"],
  ])("%s", (_, redirectUri) => {
    vi.stubGlobal("window", { opener: null, close: vi.fn() });
    expect(deliverToRp(successMessage, siteOrigin, { redirectUri })).toBe(
      "none",
    );
  });

  it("reports none when the opener is gone and no redirect was given", () => {
    vi.stubGlobal("window", { opener: { closed: true }, close: vi.fn() });
    expect(deliverToRp(successMessage, siteOrigin)).toBe("none");
    vi.stubGlobal("window", { opener: null, close: vi.fn() });
    expect(deliverToRp(successMessage, siteOrigin)).toBe("none");
  });
});

describe("what a release tells a site", () => {
  const token = (claims: string) =>
    `e30.${Buffer.from(claims).toString("base64url")}.c2ln`;

  it("adds what the assertion carries to what was asked for", () => {
    const idToken = token(
      JSON.stringify({
        iss: "https://idp.example",
        sub: "1",
        nonce: "n",
        name: "Alice",
        email: "a@b.example",
        email_verified: true,
        groups: ["staff"],
      }),
    );
    expect(releasedScope("openid", { idToken })).toBe(
      "openid profile email groups",
    );
    expect(releasedScope("", { idToken: token('{"sub":"1"}') })).toBe("openid");
  });

  it("falls back on the session when the assertion cannot be read", () => {
    const session = { idToken: "opaque", email: "a@b.example" };
    expect(releasedScope("openid", session)).toBe("openid email");
  });
});

describe("the embeddable sign-in snippet", () => {
  afterEach(() => configureHost(createTestHost()));

  it("emits a declarative snippet and an explicit escape hatch", () => {
    configureHost(
      createTestHost({
        staticAuth: { version: "1.0.4", sri: "sha384-release" },
      }),
    );
    const base = "https://opensesame-labs.github.io/OpenSesame/";
    expect(scriptTagSrc(base)).toBe(
      "https://opensesame-labs.github.io/OpenSesame/static-auth/1.0.4/opensesame-auth.min.js",
    );
    expect(
      brokerAuthorizeUrl({ origin: siteOrigin, state: "x" }, base),
    ).toContain("/broker/authorize");
    const options = { brokerBase: base, siteOrigin };
    const snippet = staticSiteSnippet(options);
    expect(snippet).toContain("opensesame-auth.min.js");
    expect(snippet).toContain('integrity="sha384-release"');
    expect(snippet).toContain('crossorigin="anonymous"');
    expect(snippet).not.toContain("console.log");
    expect(snippet).toMatch(
      /<button[^>]*aria-label="Sign in" title="Sign in"[^>]*>\s*<svg[^>]*aria-hidden="true">.*<\/svg>\s*<\/button>/,
    );
    expect(snippet).toContain("pages_passthrough_loopback");

    const explicit = staticSiteExplicitSnippet(options);
    expect(explicit).toContain("OpenSesame.signIn(profile)");
    expect(explicit).toContain('id="opensesame-signin"');
  });

  it("refuses to embed where the host serves no SDK release", () => {
    expect(() => scriptTagSrc("https://example.org/")).toThrow(
      /no static-auth SDK release/,
    );
  });
});
