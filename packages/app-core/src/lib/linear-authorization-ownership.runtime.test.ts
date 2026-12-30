import { describe, expect, it, onTestFinished, vi } from "vitest";
import { deferred } from "./__tests__/deferred.js";
import {
  DEVICE_CONNECTOR_KEYS,
  readDeviceRows,
  readDeviceSecrets,
} from "./device-connector-records.js";
import { deviceConnection } from "./device-connectors.js";
import { kvForgetAll, kvGet, kvSeams } from "./kv.js";
import {
  beginLinearAuthorization,
  configureLinearConnector,
  finishLinearAuthorization,
} from "./linear-connectors.js";
import { linearApiSeams } from "./linear-http.js";
import { cleanupRejectedLinearGrant } from "./linear-rejected-grant.js";
import { revokeLinearConnector } from "./linear-revoke.js";
import {
  installLinearRuntimeTests,
  linearAccount,
  linearAnswers,
  linearDraft,
  linearOptions,
  linearToken,
  pendingLinear,
} from "./linear-runtime.test-support.js";
import { linearGrant } from "./linear-store.js";
import {
  type NativeOAuthBrowserPort,
  bindNativeOAuthBrowserPort,
} from "./native-oauth-browser-port.js";

installLinearRuntimeTests();

type Attempt = {
  live: boolean;
  close: ReturnType<typeof vi.fn<() => void>>;
  callback: ReturnType<typeof deferred<string>>;
  state?: string;
};

function browserFixture() {
  const attempts: Attempt[] = [];
  let current: Attempt | undefined;
  const prepare = vi.fn(() => {
    if (current?.live) throw new Error("Previous consent still pending");
    const attempt: Attempt = {
      live: true,
      close: vi.fn(() => {
        attempt.live = false;
        if (current === attempt) current = undefined;
      }),
      callback: deferred<string>(),
    };
    attempts.push(attempt);
    current = attempt;
    return attempt.close;
  });
  const capture = vi.fn(() => {
    const original = current;
    if (!original) throw new Error("Missing original consent reservation");
    return () => {
      if (!original.live) throw new Error("Original consent ended");
    };
  });
  const authorize = vi.fn<NonNullable<NativeOAuthBrowserPort["authorize"]>>(
    async (_url, options) => {
      if (!current) throw new Error("Missing prepared consent");
      current.state = options.state;
      return current.callback.promise;
    },
  );
  onTestFinished(
    bindNativeOAuthBrowserPort({
      redirectUri:
        "https://app.example.org/OpenSesame/auth/native-connector.html",
      prepareAuthorization: prepare,
      captureAuthorizationGuard: capture,
      authorize,
      navigate: vi.fn(),
      scrubCallback: vi.fn(),
    }),
  );
  return { attempts, prepare, capture, authorize };
}

function callback(attempt: Attempt, denied = false) {
  if (!attempt.state) throw new Error("Actual pending consent state missing");
  return new URLSearchParams({
    native_state: attempt.state,
    ...(denied
      ? { native_error: "access_denied" }
      : { native_code: "provider-issued-code" }),
  }).toString();
}

async function start(browser: ReturnType<typeof browserFixture>, name: string) {
  const index = browser.attempts.length;
  const promise = configureLinearConnector(
    { ...linearDraft("oauth"), name },
    linearOptions,
  );
  void promise.catch(() => {});
  await vi.waitFor(() =>
    expect(browser.authorize).toHaveBeenCalledTimes(index + 1),
  );
  const attempt = browser.attempts[index];
  const row = readDeviceRows().find((entry) => entry.displayName === name);
  if (!attempt || !row) throw new Error("Actual saved consent required");
  expect(pendingLinear(row.connectionId).state).toBe(attempt.state);
  return { attempt, id: row.connectionId, promise };
}

async function finishDenied(entry: Awaited<ReturnType<typeof start>>) {
  entry.attempt.callback.resolve(callback(entry.attempt, true));
  await expect(entry.promise).rejects.toThrow("declined");
}

it("rejects late A before exchange when a real B owns the newer browser guard", async () => {
  const browser = browserFixture();
  const fetcher = linearAnswers(
    { body: linearToken },
    { body: { data: linearAccount } },
  );
  const a = await start(browser, "Original A");
  a.attempt.live = false;
  const b = await start(browser, "New B");
  const pendingB = pendingLinear(b.id);
  try {
    a.attempt.callback.resolve(callback(a.attempt));
    await expect(a.promise).rejects.toThrow(/consent ended|cancelled/);
    expect(fetcher).not.toHaveBeenCalled();
    expect(linearGrant(a.id, "app")).toBeNull();
    expect(deviceConnection(a.id)?.status).toBe("pending");
    expect(readDeviceSecrets()[a.id]?.linear_pending).toBeUndefined();
    expect(pendingLinear(b.id)).toEqual(pendingB);
    expect(b.attempt.close).not.toHaveBeenCalled();
    expect(b.attempt.live).toBe(true);
    expect(a.attempt.close).toHaveBeenCalledOnce();
  } finally {
    await finishDenied(b);
  }
});

it("cleans up an issued A grant after cancellation during token exchange without touching B", async () => {
  const browser = browserFixture();
  const token = deferred<Response>();
  const fetcher = vi.fn<typeof linearApiSeams.fetch>(async (url) => {
    if (String(url).endsWith("/oauth/token")) return token.promise;
    expect(String(url)).toBe("https://api.linear.app/oauth/revoke");
    return Response.json(null);
  });
  linearApiSeams.fetch = fetcher;
  const a = await start(browser, "Held exchange A");
  a.attempt.callback.resolve(callback(a.attempt));
  await vi.waitFor(() => expect(fetcher).toHaveBeenCalledOnce());
  a.attempt.live = false;
  const b = await start(browser, "Independent B");
  const pendingB = pendingLinear(b.id);
  try {
    token.resolve(Response.json(linearToken));
    await expect(a.promise).rejects.toThrow(/consent ended|cancelled/);
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(
      fetcher.mock.calls
        .slice(1)
        .map(([, init]) =>
          new URLSearchParams(String(init?.body)).get("token"),
        ),
    ).toEqual([linearToken.refresh_token, linearToken.access_token]);
    expect(linearGrant(a.id, "app")).toBeNull();
    expect(deviceConnection(a.id)?.status).toBe("pending");
    expect(pendingLinear(b.id)).toEqual(pendingB);
    expect(b.attempt.close).not.toHaveBeenCalled();
    expect(b.attempt.live).toBe(true);
  } finally {
    await finishDenied(b);
  }
});

it("releases the original reservation once if the originating observer refuses it before any write", async () => {
  const browser = browserFixture();
  const fetcher = linearAnswers();
  await expect(
    configureLinearConnector(
      linearDraft("oauth"),
      linearOptions,
      undefined,
      undefined,
      () => {
        throw new Error("Originating view ended");
      },
    ),
  ).rejects.toThrow("Originating view ended");
  expect(browser.prepare).toHaveBeenCalledOnce();
  expect(browser.attempts[0]?.close).toHaveBeenCalledOnce();
  expect(browser.authorize).not.toHaveBeenCalled();
  expect(readDeviceRows()).toEqual([]);
  expect(readDeviceSecrets()).toEqual({});
  expect(fetcher).not.toHaveBeenCalled();
});

const rejected = {
  accessToken: "rejected-access",
  refreshToken: "rejected-refresh",
  expiresAt: Date.now() + 86_400_000,
  scopes: ["read"],
};

/** A fresh reader sees only the bytes that the durable port committed. */
function reloadCommittedSnapshot(): void {
  const snapshot = new Map<string, string | null>(
    DEVICE_CONNECTOR_KEYS.map((key) => [key, kvGet(key)]),
  );
  kvForgetAll();
  vi.mocked(kvSeams.kvGet).mockImplementation(
    (key) => snapshot.get(key) ?? null,
  );
  vi.mocked(kvSeams.kvSetDurable).mockImplementation(async (key, value) => {
    snapshot.set(key, value);
  });
}

async function failedConsent() {
  const saved = await configureLinearConnector(
    linearDraft("oauth"),
    linearOptions,
  );
  const pending = pendingLinear(saved.connectionId);
  linearAnswers(
    { body: linearToken },
    {
      body: {
        data: {
          ...linearAccount,
          organization: {
            id: "other-workspace",
            name: "Other",
            urlKey: "other",
          },
        },
      },
    },
    { body: {}, status: 503 },
  );
  await expect(
    finishLinearAuthorization(
      `?linear_state=${pending.state}&linear_code=rejected`,
    ),
  ).rejects.toThrow("cleanup failed");
  return saved.connectionId;
}

describe("durable compensation of rejected Linear consent", () => {
  it("retains a wrong-workspace grant across rehydration and cleans it before reconnecting without a verified identity", async () => {
    const id = await failedConsent();
    expect(readDeviceSecrets()[id]?.linear_cleanup_app).toContain(
      "private-access",
    );
    expect(JSON.stringify(readDeviceRows())).not.toContain("private-access");
    reloadCommittedSnapshot();
    expect(deviceConnection(id)?.status).toBe("pending");
    const provider = linearAnswers({ body: null }, { body: null });
    await beginLinearAuthorization(id, "app");
    expect(readDeviceSecrets()[id]?.linear_cleanup_app).toBeUndefined();
    expect(pendingLinear(id).actor).toBe("app");
    const tokens = provider.mock.calls.map(([, init]) =>
      new URLSearchParams(String(init?.body)).get("token"),
    );
    expect(tokens).toEqual(["private-refresh", "private-access"]);
  });

  it("cleans rejected consent after rehydration before disconnect deletes its sealed record", async () => {
    const id = await failedConsent();
    reloadCommittedSnapshot();
    const provider = linearAnswers({ body: null }, { body: null });
    await revokeLinearConnector(id);
    expect(provider).toHaveBeenCalledTimes(2);
    expect(deviceConnection(id)).toBeNull();
    expect(readDeviceSecrets()[id]).toBeUndefined();
  });

  it("seals a compensation refresh rotation before subsequent cleanup fails and retries both pairs", async () => {
    const saved = await configureLinearConnector(
      linearDraft("oauth"),
      linearOptions,
    );
    linearAnswers(
      { body: {}, status: 400 },
      {
        body: {
          ...linearToken,
          access_token: "rotated-access",
          refresh_token: "rotated-refresh",
        },
      },
      { body: null },
      { body: {}, status: 503 },
    );
    await expect(
      cleanupRejectedLinearGrant(
        saved.connectionId,
        "app",
        rejected,
        "client-1",
      ),
    ).rejects.toMatchObject({ status: 503 });
    reloadCommittedSnapshot();
    const queue = readDeviceSecrets()[saved.connectionId]?.linear_cleanup_app;
    expect(queue).toContain("rejected-access");
    expect(queue).toContain("rotated-refresh");
    expect(JSON.stringify(readDeviceRows())).not.toContain("rotated-refresh");
    linearAnswers(
      { body: {}, status: 400 },
      { body: { error: "invalid_grant" }, status: 400 },
      { body: {}, status: 400 },
      { body: {}, status: 401 },
      { body: null },
      { body: null },
    );
    await revokeLinearConnector(saved.connectionId);
    expect(readDeviceSecrets()[saved.connectionId]).toBeUndefined();
  });
});
