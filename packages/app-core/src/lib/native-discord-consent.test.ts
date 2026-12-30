import { expect, it, onTestFinished, vi } from "vitest";
import { deferred } from "./__tests__/deferred.js";
import {
  beginNativeBrowserAuthorization,
  configureNativeBrowserOAuthConnector,
} from "./native-browser-oauth-connectors.js";
import { retryNativeConnectorCleanup } from "./native-connector-lifecycle.js";
import {
  loadNativeConnectorRecord,
  readNativeConnector,
} from "./native-connector-store.js";
import { bindNativeProviderTransport } from "./native-connector-transport.js";
import {
  installNativeOAuthTests,
  oauthAuthority,
  oauthDraft,
} from "./native-oauth.test-support.js";
import {
  type NativeOAuthBrowserPort,
  type NativeOAuthImplicitAuthorization,
  bindNativeOAuthBrowserPort,
} from "./native-oauth-browser-port.js";
import { NativeOAuthError } from "./native-oauth-errors.js";

installNativeOAuthTests();
const token = {
  accessToken: "private-issued-discord",
  expiresAt: Date.now() + 3600000,
  scopes: ["identify"],
  protocolValid: true,
};
function replies(
  provider: ReturnType<typeof oauthAuthority>,
  clientId = "public-browser-client",
) {
  provider.replies.push(
    {
      body: {
        application: { id: clientId },
        user: { id: "12345" },
        scopes: ["identify"],
        expires: new Date(Date.now() + 3600000).toISOString(),
      },
    },
    {
      body: {
        id: "12345",
        username: "actual-discord-user",
        global_name: "Discord owner",
      },
    },
  );
}
async function discord() {
  const provider = oauthAuthority("discord");
  const { connectionId: id } = await configureNativeBrowserOAuthConnector(
    oauthDraft("discord"),
  );
  return { provider, id };
}
function browser(
  authorize: NativeOAuthImplicitAuthorization["authorize"] = async (
    _,
    options,
  ) => {
    await options.retain(token);
    return token;
  },
  signal?: AbortSignal,
) {
  const close = vi.fn();
  const port: NativeOAuthBrowserPort = {
    redirectUri: "https://selfhost.example/auth/native-connector.html",
    navigate: vi.fn(),
    scrubCallback: vi.fn(),
    prepareImplicitAuthorization: async () => ({
      state: "e".repeat(64),
      redirectUri: "https://selfhost.example/auth/native-implicit.html",
      authorize,
      close,
    }),
  };
  if (signal)
    port.captureAuthorizationGuard = () => () => {
      if (signal.aborted) throw new NativeOAuthError("denied");
    };
  onTestFinished(bindNativeOAuthBrowserPort(port));
  return close;
}

it("uses approved implicit consent and seals the actual bearer before acknowledging its return", async () => {
  const { provider, id } = await discord();
  replies(provider);
  const authorize = vi.fn(
    async (
      url: string,
      options: {
        expiresAt: number;
        retain: (issued: typeof token) => Promise<void>;
      },
    ) => {
      const consent = new URL(url);
      expect(consent.origin + consent.pathname).toBe(
        "https://discord.com/oauth2/authorize",
      );
      expect(consent.searchParams.get("response_type")).toBe("token");
      expect(consent.searchParams.has("client_secret")).toBe(false);
      await options.retain(token);
      expect(
        loadNativeConnectorRecord(id)?.privateState.recovery[0]?.grant
          ?.accessToken,
      ).toBe(token.accessToken);
      return token;
    },
  );

  const close = browser(authorize);
  await beginNativeBrowserAuthorization(id);
  expect(readNativeConnector(id)?.status).toBe("connected");
  expect(readNativeConnector(id)?.identity?.id).toBe("12345");
  expect(close).toHaveBeenCalled();
  expect(provider.fetch.mock.calls.map(([url]) => String(url))).toEqual([
    "https://discord.com/api/v10/oauth2/@me",
    "https://discord.com/api/v10/users/@me",
  ]);
});

it("refuses tokens belonging to another Discord application and never reports them connected", async () => {
  const { provider, id } = await discord();
  replies(provider, "other-app");
  browser();
  await expect(beginNativeBrowserAuthorization(id)).rejects.toThrow();
  expect(readNativeConnector(id)?.status).not.toBe("connected");
});

it("retains an unobserved return outcome without pretending provider consent was revoked", async () => {
  const { id } = await discord();
  browser(async () => {
    throw new Error("Return was lost");
  });
  await expect(beginNativeBrowserAuthorization(id)).rejects.toThrow();
  expect(
    readNativeConnector(id)?.configuration.parameters.authorization_outcome,
  ).toBe("exchange-unobserved");
  expect(loadNativeConnectorRecord(id)?.privateState.recovery[0]?.kind).toBe(
    "revoke",
  );
});

it("keeps an observed token recoverable but refuses activation when consent is canceled during its deferred handoff", async () => {
  const { provider, id } = await discord();
  const gate = deferred();
  const cancelled = new AbortController();
  browser(async (_, options) => {
    await options.retain(token);
    await gate.promise;
    if (cancelled.signal.aborted) throw new NativeOAuthError("denied");
    return token;
  });
  const rejected = expect(beginNativeBrowserAuthorization(id)).rejects.toThrow(
    "declined",
  );
  await vi.waitFor(() =>
    expect(
      loadNativeConnectorRecord(id)?.privateState.recovery[0]?.grant
        ?.accessToken,
    ).toBe(token.accessToken),
  );
  cancelled.abort();
  gate.resolve();
  await rejected;
  expect(readNativeConnector(id)?.status).toBe("cleanup");
  expect(
    loadNativeConnectorRecord(id)?.privateState.grants.user,
  ).toBeUndefined();
  expect(provider.fetch).not.toHaveBeenCalled();
  const cleared = await retryNativeConnectorCleanup(id);
  expect(cleared.status).toBe("configuration");
  expect(cleared.recovery).toEqual([]);
});

it("refuses activation when Cancel arrives during actual provider verification after token handoff", async () => {
  const { provider, id } = await discord();
  const cancelled = new AbortController();
  const gate = deferred();
  const request = vi.fn(async () => {
    await gate.promise;
    return new Response(
      JSON.stringify({
        application: { id: "public-browser-client" },
        user: { id: "12345" },
        scopes: ["identify"],
        expires: new Date(Date.now() + 3600000).toISOString(),
      }),
    );
  });
  const transportDispose = bindNativeProviderTransport({
    fetch: request,
    assertCurrent: provider.assertCurrent,
  });
  onTestFinished(transportDispose);
  browser(undefined, cancelled.signal);
  const rejected = expect(
    beginNativeBrowserAuthorization(id),
  ).rejects.toThrow();
  await vi.waitFor(() => expect(request).toHaveBeenCalledOnce());
  cancelled.abort();
  gate.resolve();
  await rejected;
  expect(readNativeConnector(id)?.status).toBe("cleanup");
  expect(
    loadNativeConnectorRecord(id)?.privateState.grants.user,
  ).toBeUndefined();
  expect(
    loadNativeConnectorRecord(id)?.privateState.recovery[0]?.grant?.accessToken,
  ).toBe(token.accessToken);
});
