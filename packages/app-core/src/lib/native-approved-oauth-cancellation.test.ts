import { afterEach, expect, it, onTestFinished, vi } from "vitest";
import { requestNativeGoogleToken } from "../browser/native-google-oauth.js";
import { deferred } from "./__tests__/deferred.js";
import { kvSeams } from "./kv.js";
import { cancelNativeBrowserConsent as cancel } from "./native-browser-oauth-cancel.js";
import {
  beginNativeBrowserAuthorization,
  configureNativeBrowserOAuthConnector,
  finishNativeBrowserAuthorization,
  verifyNativeBrowserOAuthConnector as verify,
} from "./native-browser-oauth-connectors.js";
import type { IssuedNativeOAuthToken } from "./native-browser-oauth-token.js";
import {
  loadNativeConnectorRecord,
  readNativeConnector,
} from "./native-connector-store.js";
import {
  gitlabAccount,
  installNativeOAuthTests,
  oauthAuthority,
  oauthCallback,
  oauthDraft,
  oauthPending,
  oauthToken,
} from "./native-oauth.test-support.js";
import {
  type NativeOAuthBrowserPort,
  bindNativeOAuthBrowserPort,
} from "./native-oauth-browser-port.js";
import { NativeOAuthError } from "./native-oauth-errors.js";
import * as session from "./native-oauth-session.js";

/** Cancellation cannot activate observed grants, including the final durable close boundary. */
installNativeOAuthTests();
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function setup() {
  const provider = oauthAuthority();
  let cancelled = false;
  const dispose = bindNativeOAuthBrowserPort({
    redirectUri: "https://selfhost.example/auth/native-connector.html",
    navigate: provider.navigate,
    scrubCallback: provider.scrubCallback,
    captureAuthorizationGuard: () => () => {
      if (cancelled) throw new NativeOAuthError("denied");
    },
  });
  const draft = await configureNativeBrowserOAuthConnector(oauthDraft());
  await beginNativeBrowserAuthorization(draft.connectionId);
  return {
    provider,
    draft,
    dispose,
    cancel: () => {
      cancelled = true;
    },
  };
}
function assertRetained(id: string) {
  const record = loadNativeConnectorRecord(id);
  expect(record?.privateState.recovery[0]?.grant?.accessToken).toBe(
    "private-issued-access",
  );
  expect(record?.privateState.grants.user).toBeUndefined();
  expect(record?.privateState.verification).toBeNull();
  expect(record?.runtime.grants).toEqual([]);
  expect(readNativeConnector(id)?.status).toBe("cleanup");
}
it("retains a sent credential mutation's late token reply after Cancel and refuses resource verification", async () => {
  const s = await setup();
  const reached = deferred();
  const resume = deferred();
  s.provider.fetch.mockImplementation(async () => {
    reached.resolve();
    await resume.promise;
    return new Response(JSON.stringify(oauthToken()), { status: 200 });
  });
  try {
    const rejected = expect(
      finishNativeBrowserAuthorization(oauthCallback(s.draft.connectionId)),
    ).rejects.toThrow();
    await reached.promise;
    s.cancel();
    resume.resolve();
    await rejected;
    assertRetained(s.draft.connectionId);
    expect(s.provider.fetch).toHaveBeenCalledTimes(1);
  } finally {
    resume.resolve();
    s.dispose();
  }
});
it("refuses activation when Cancel occurs during the actual account API verification request", async () => {
  const s = await setup();
  const reached = deferred();
  const resume = deferred();
  let count = 0;
  s.provider.fetch.mockImplementation(async () => {
    count++;
    if (count === 1)
      return new Response(JSON.stringify(oauthToken()), { status: 200 });
    reached.resolve();
    await resume.promise;
    return new Response(JSON.stringify(gitlabAccount), { status: 200 });
  });
  try {
    const rejected = expect(
      finishNativeBrowserAuthorization(oauthCallback(s.draft.connectionId)),
    ).rejects.toThrow();
    await reached.promise;
    s.cancel();
    resume.resolve();
    await rejected;
    assertRetained(s.draft.connectionId);
  } finally {
    resume.resolve();
    s.dispose();
  }
});
it("aborts final activation before the guarded durable close and preserves the previously sealed recovery", async () => {
  const s = await setup();
  const reached = deferred();
  const resume = deferred();
  s.provider.replies.push({ body: oauthToken() }, { body: gitlabAccount });
  const durable = vi.mocked(kvSeams.kvSetDurable).getMockImplementation();
  if (!durable) throw new Error("Missing durable test seam");
  vi.mocked(kvSeams.kvSetDurable).mockImplementation(
    async (key, value, beforeCommit) => {
      if (beforeCommit) {
        reached.resolve();
        await resume.promise;
        beforeCommit();
      }
      await durable(key, value, beforeCommit);
    },
  );
  try {
    const rejected = expect(
      finishNativeBrowserAuthorization(oauthCallback(s.draft.connectionId)),
    ).rejects.toThrow();
    await reached.promise;
    s.cancel();
    resume.resolve();
    await rejected;
    assertRetained(s.draft.connectionId);
  } finally {
    resume.resolve();
    s.dispose();
  }
});

for (const mode of ["cancel", "lock"] as const) {
  it(`retains Google's issued credential without activation when ${mode} occurs during durable journaling`, async () => {
    vi.stubGlobal("__NATIVE_GOOGLE_HEADER_SECURITY__", false);
    vi.stubGlobal("crossOriginIsolated", false);
    const provider = oauthAuthority("google");
    let cancelled = false;
    const release = bindNativeOAuthBrowserPort({
      redirectUri: "https://selfhost.example/auth/native-connector.html",
      navigate: provider.navigate,
      scrubCallback: provider.scrubCallback,
      googleToken: requestNativeGoogleToken,
      captureAuthorizationGuard: () => () => {
        if (cancelled) throw new NativeOAuthError("denied");
      },
      prepareImplicitAuthorization: async () => ({
        state: "encrypted-google-public-state",
        redirectUri: "https://selfhost.example/auth/native-google.html",
        close: vi.fn(),
        authorize: async (_url, options) => {
          const token: IssuedNativeOAuthToken = {
            accessToken: "known-issued-google-token",
            expiresAt: Date.now() + 3600_000,
            scopes: [
              "openid",
              "https://www.googleapis.com/auth/userinfo.email",
            ],
            protocolValid: true,
          };
          await options.retain(token);
          if (cancelled) throw new NativeOAuthError("denied");
          return token;
        },
      }),
    });
    const blocked = deferred();
    const reached = deferred();
    const journal = session.journalNativeOAuthGrant;
    vi.spyOn(session, "journalNativeOAuthGrant").mockImplementation(
      async (...args) => {
        reached.resolve();
        await blocked.promise;
        return journal(...args);
      },
    );
    try {
      const draft = await configureNativeBrowserOAuthConnector(
        oauthDraft("google"),
      );
      const attempt = beginNativeBrowserAuthorization(draft.connectionId);
      const rejected = expect(attempt).rejects.toThrow(
        mode === "cancel" ? "declined" : "Disposed lease",
      );
      await reached.promise;
      if (mode === "cancel") cancelled = true;
      else
        provider.assertCurrent.mockImplementation(() => {
          throw new Error("Disposed lease");
        });
      blocked.resolve();
      await rejected;
      const record = loadNativeConnectorRecord(draft.connectionId);
      expect(record?.privateState.recovery[0]?.grant?.accessToken).toBe(
        "known-issued-google-token",
      );
      expect(record?.runtime.grants).toEqual([]);
      expect(record?.privateState.verification).toBeNull();
      expect(readNativeConnector(draft.connectionId)?.status).toBe("cleanup");
      expect(provider.fetch).not.toHaveBeenCalled();
    } finally {
      blocked.resolve();
      release();
    }
  });
}

function popup(
  { navigate, scrubCallback }: ReturnType<typeof oauthAuthority>,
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
  oauthAuthority();
  const { connectionId: id } = await configureNativeBrowserOAuthConnector(
    oauthDraft(),
  );
  await beginNativeBrowserAuthorization(id);
  return { id, state: oauthPending(id).state };
}

function expectCleared(id: string) {
  const state = loadNativeConnectorRecord(id)?.privateState;
  expect(state?.pending).toEqual({});
  expect(state?.recovery).toEqual([]);
}

it("removes only the matching unexchanged consent and leaves another state intact", async () => {
  const { id, state } = await pendingConsent();
  await cancel(id, "another-unrelated-state");
  expect(oauthPending(id).state).toBe(state);
  await cancel(id, state);
  expectCleared(id);
});

it("does not clear a newer consent started after the dismissed window", async () => {
  const { id, state } = await pendingConsent();
  await beginNativeBrowserAuthorization(id);
  const current = oauthPending(id).state;
  await cancel(id, state);
  expect(oauthPending(id).state).toBe(current);
});

it("clears a popup failure's pending transaction without clearing issued-grant recovery", async () => {
  const provider = oauthAuthority();
  const { connectionId: id } = await configureNativeBrowserOAuthConnector(
    oauthDraft(),
  );
  popup(provider, {
    authorize: async () => {
      throw new Error("Popup dismissed");
    },
  });
  await expect(beginNativeBrowserAuthorization(id)).rejects.toThrow(
    "dismissed",
  );
  expectCleared(id);
});

async function googleConsent(denied = false) {
  const provider = oauthAuthority("google");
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
  const { connectionId: id } = await configureNativeBrowserOAuthConnector(
    oauthDraft("google"),
  );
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
  await beginNativeBrowserAuthorization(id);
  const view = readNativeConnector(id);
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
  expect(readNativeConnector(id)?.status).toBe("reauthorize");
});

it("authoritative Google SDK denial clears its unminted intent and permits another consent attempt", async () => {
  const { id, provider } = await googleConsent(true);
  await expect(beginNativeBrowserAuthorization(id)).rejects.toThrow("declined");
  expect(readNativeConnector(id)?.status).toBe("configuration");
  expect(readNativeConnector(id)?.recovery).toEqual([]);
  expect(provider.fetch).not.toHaveBeenCalled();
});
