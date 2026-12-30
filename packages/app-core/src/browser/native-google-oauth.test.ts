import { afterEach, expect, it, vi } from "vitest";
import type { IssuedNativeOAuthToken } from "../lib/native-browser-oauth-token.js";
import { bindNativeOAuthBrowserPort } from "../lib/native-oauth-browser-port.js";
import {
  nativeGoogleBrowserAvailable,
  requestNativeGoogleToken,
} from "./native-google-oauth.js";
import { readNativeGoogleRequest } from "./native-google-request.js";
import { createNativeImplicitKey } from "./native-implicit-crypto.js";

const releases: (() => void)[] = [];
afterEach(() => {
  for (const release of releases.splice(0)) release();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
function bridge() {
  vi.stubGlobal("__NATIVE_GOOGLE_HEADER_SECURITY__", false);
  vi.stubGlobal("crossOriginIsolated", false);
  const close = vi.fn();
  const authorize = vi.fn(
    async (
      _url: string,
      options: {
        expiresAt: number;
        retain: (token: IssuedNativeOAuthToken) => Promise<void>;
      },
    ) => {
      const token = {
        accessToken: "actual-google-sdk-access",
        expiresAt: Date.now() + 3600_000,
        scopes: ["openid"],
        protocolValid: true,
      };
      await options.retain(token);
      return token;
    },
  );
  const prepare = vi.fn(async () => ({
    state: "encrypted-public-state",
    redirectUri: "https://selfhost.example/auth/native-google.html",
    authorize,
    close,
  }));
  releases.push(
    bindNativeOAuthBrowserPort({
      redirectUri: "https://selfhost.example/auth/native-connector.html",
      navigate: vi.fn(),
      scrubCallback: vi.fn(),
      prepareImplicitAuthorization: prepare,
    }),
  );
  return { prepare, authorize, close };
}
it("uses reserved encrypted Google consent and retains the minted token before success", async () => {
  const consent = bridge();
  const retain = vi.fn(async () => undefined);
  const assertCurrent = vi.fn();
  await requestNativeGoogleToken(
    "public-client",
    ["openid"],
    retain,
    assertCurrent,
  );
  expect(consent.prepare).toHaveBeenCalledWith("google");
  const call = consent.authorize.mock.calls[0];
  if (!call) throw new Error("Google consent was not requested");
  const [raw, options] = call;
  const url = new URL(raw);
  const params = new URLSearchParams(url.hash.slice(1));
  expect(url.origin + url.pathname).toBe(
    "https://selfhost.example/auth/native-google.html",
  );
  expect(params.get("clientId")).toBe("public-client");
  expect(JSON.parse(params.get("scopes") ?? "null")).toEqual(["openid"]);
  expect(params.get("state")).toBe("encrypted-public-state");
  expect(Number(params.get("expiresAt"))).toBe(options.expiresAt);
  expect(options.expiresAt - Date.now()).toBeGreaterThan(590_000);
  expect(retain).toHaveBeenCalledWith(
    expect.objectContaining({ accessToken: "actual-google-sdk-access" }),
  );
  expect(consent.close).toHaveBeenCalledOnce();
});
function requestConsent(assertCurrent = () => {}) {
  return requestNativeGoogleToken("client", [], async () => {}, assertCurrent);
}

it("rejects strict isolation before preparing any consent", async () => {
  const consent = bridge();
  vi.stubGlobal("__NATIVE_GOOGLE_HEADER_SECURITY__", true);
  expect(nativeGoogleBrowserAvailable()).toBe(false);
  await expect(requestConsent()).rejects.toThrow("Cross-Origin-Opener-Policy");
  expect(consent.prepare).not.toHaveBeenCalled();
});

it("does not start consent after the captured activation expires", async () => {
  const consent = bridge();
  const expired = () => {
    throw new Error("Disposed lease");
  };
  await expect(requestConsent(expired)).rejects.toThrow("Disposed lease");
  expect(consent.prepare).not.toHaveBeenCalled();
});

it("closes a reserved consent when sealing fails", async () => {
  const consent = bridge();
  const fail = async () => {
    throw new Error("Cannot seal");
  };
  await expect(
    requestNativeGoogleToken("client", ["openid"], fail, () => {}),
  ).rejects.toThrow("Cannot seal");
  expect(consent.close).toHaveBeenCalledOnce();
});

function requestFragment(state: string, expiresAt = "61000") {
  return new URLSearchParams({
    clientId: "public-client",
    scopes: '["openid"]',
    state,
    expiresAt,
  }).toString();
}

it("binds bounded Google page parameters to its encrypted receiver provider and deadline", async () => {
  const { state } = await createNativeImplicitKey("google", "n".repeat(32));
  const fragment = requestFragment(state);
  expect(readNativeGoogleRequest(fragment, 1000)).toMatchObject({
    clientId: "public-client",
    scopes: ["openid"],
    state,
    expiresAt: 61000,
  });
  expect(() => readNativeGoogleRequest(fragment, 61000)).toThrow("expired");
  expect(() =>
    readNativeGoogleRequest(`${fragment}&state=another`, 1000),
  ).toThrow("Invalid");
  expect(() => readNativeGoogleRequest(fragment, Number.NaN)).toThrow(
    "expired",
  );
});
it("rejects wrong-provider receiver and excessive authorization lifetime", async () => {
  const { state } = await createNativeImplicitKey("discord", "n".repeat(32));
  expect(() => readNativeGoogleRequest(requestFragment(state), 1000)).toThrow(
    "mismatched",
  );
  const google = await createNativeImplicitKey("google", "n".repeat(32));
  expect(() =>
    readNativeGoogleRequest(requestFragment(google.state, "601002"), 1000),
  ).toThrow("expired");
});
