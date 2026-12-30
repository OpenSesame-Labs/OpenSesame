import { afterEach, expect, it, onTestFinished, vi } from "vitest";
import { requestNativeGoogleToken } from "../browser/native-google-oauth.js";
import { cancelNativeBrowserConsent as cancel } from "./native-browser-oauth-cancel.js";
import {
  beginNativeBrowserAuthorization as begin,
  configureNativeBrowserOAuthConnector as configure,
  verifyNativeBrowserOAuthConnector as verify,
} from "./native-browser-oauth-connectors.js";
import type { IssuedNativeOAuthToken } from "./native-browser-oauth-token.js";
import {
  loadNativeConnectorRecord,
  readNativeConnector as read,
} from "./native-connector-store.js";
import * as oauth from "./native-oauth.test-support.js";
import {
  type NativeOAuthBrowserPort,
  bindNativeOAuthBrowserPort,
} from "./native-oauth-browser-port.js";
import { NativeOAuthError } from "./native-oauth-errors.js";

oauth.installNativeOAuthTests();
afterEach(() => vi.unstubAllGlobals());

function popup(
  { navigate, scrubCallback }: ReturnType<typeof oauth.oauthAuthority>,
  options: Partial<NativeOAuthBrowserPort>,
) {
  const release = bindNativeOAuthBrowserPort({
    redirectUri: "https://selfhost.example/auth/native-connector.html",
    navigate,
    scrubCallback,
    ...options,
  });
  onTestFinished(release);
}

async function pendingConsent() {
  oauth.oauthAuthority();
  const { connectionId: id } = await configure(oauth.oauthDraft());
  await begin(id);
  return { id, state: oauth.oauthPending(id).state };
}

function expectCleared(id: string) {
  const state = loadNativeConnectorRecord(id)?.privateState;
  expect(state?.pending).toEqual({});
  expect(state?.recovery).toEqual([]);
}

it("removes only the matching unexchanged consent and leaves another state intact", async () => {
  const { id, state } = await pendingConsent();
  await cancel(id, "another-unrelated-state");
  expect(oauth.oauthPending(id).state).toBe(state);
  await cancel(id, state);
  expectCleared(id);
});

it("does not clear a newer consent started after the dismissed window", async () => {
  const { id, state } = await pendingConsent();
  await begin(id);
  const current = oauth.oauthPending(id).state;
  await cancel(id, state);
  expect(oauth.oauthPending(id).state).toBe(current);
});

it("clears a popup failure's pending transaction without clearing issued-grant recovery", async () => {
  const provider = oauth.oauthAuthority();
  const { connectionId: id } = await configure(oauth.oauthDraft());
  popup(provider, {
    authorize: async () => {
      throw new Error("Popup dismissed");
    },
  });
  await expect(begin(id)).rejects.toThrow("dismissed");
  expectCleared(id);
});

async function googleConsent(denied = false) {
  const provider = oauth.oauthAuthority("google");
  vi.stubGlobal("__NATIVE_GOOGLE_HEADER_SECURITY__", false);
  vi.stubGlobal("crossOriginIsolated", false);
  const prepare = vi.fn(async () => ({
    state: "encrypted-google-public-state",
    redirectUri: "https://selfhost.example/auth/native-google.html",
    close: vi.fn(),
    authorize: async (
      _url: string,
      options: { retain: (token: IssuedNativeOAuthToken) => Promise<void> },
    ) => {
      if (denied) throw new NativeOAuthError("denied");
      const token = {
        accessToken: "private-google-sdk-access",
        expiresAt: Date.now() + 1000,
        scopes: ["openid", "https://www.googleapis.com/auth/userinfo.email"],
        protocolValid: true,
      };
      await options.retain(token);
      return token;
    },
  }));
  popup(provider, {
    googleToken: requestNativeGoogleToken,
    prepareImplicitAuthorization: prepare,
  });
  const { connectionId: id } = await configure(oauth.oauthDraft("google"));
  return { provider, prepare, id };
}

it("Google SDK authorization seals its actual token and verifies userinfo; expiry requires a new popup rather than a fabricated refresh", async () => {
  const { provider, prepare, id } = await googleConsent();
  provider.replies.push({
    body: {
      sub: "actual-google-user",
      email: "owner@example.test",
      name: "Google owner",
    },
  });
  await begin(id);
  const view = read(id);
  expect(view?.status).toBe("connected");
  expect(view?.identity).toMatchObject({
    id: "actual-google-user",
    label: "Google owner",
    assurance: "account-verified",
  });
  expect(prepare).toHaveBeenCalledWith("google");
  const [url, init] = provider.fetch.mock.calls[0] ?? [];
  expect(String(url)).toBe("https://openidconnect.googleapis.com/v1/userinfo");
  const auth = new Headers(init?.headers).get("authorization");
  expect(auth).toBe("Bearer private-google-sdk-access");
  expect(provider.navigate).not.toHaveBeenCalled();
  vi.useFakeTimers();
  vi.setSystemTime(Date.now() + 2000);
  await expect(verify(id)).rejects.toThrow("expired");
  expect(provider.fetch).toHaveBeenCalledTimes(1);
  expect(read(id)?.status).toBe("reauthorize");
});

it("authoritative Google SDK denial clears its unminted intent and permits another consent attempt", async () => {
  const { id, provider } = await googleConsent(true);
  await expect(begin(id)).rejects.toThrow("declined");
  expect(read(id)?.status).toBe("configuration");
  expect(read(id)?.recovery).toEqual([]);
  expect(provider.fetch).not.toHaveBeenCalled();
});
