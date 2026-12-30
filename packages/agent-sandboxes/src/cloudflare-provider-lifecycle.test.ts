import type { BrowserDriver } from "@opensesame/cua-password-reset";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CdpConnection, type CdpSocket } from "./cdp-connection.js";
import {
  CloudflareBrowserRunClient,
  CloudflareSessionCleanupError,
} from "./cloudflare-client.js";
import { CloudflareSandboxProvider } from "./cloudflare-provider.js";
import type { CloudflareTemporaryAccount } from "./cloudflare-provisioning.js";
import { SandboxClaimRequiredError } from "./types.js";

const TEMPORARY_ACCOUNT: CloudflareTemporaryAccount = {
  accountId: "acct-temp",
  apiToken: "temp-token",
  claimUrl: "https://dash.cloudflare.com/claim-preview?claimToken=abc",
  accountExpiresAt: "2999-01-01T00:00:00Z",
  claimExpiresAt: "2999-01-01T00:00:00Z",
};

async function captureError<T>(run: () => Promise<T>): Promise<Error> {
  try {
    await run();
  } catch (error) {
    if (error instanceof Error) return error;
    throw new Error("expected an Error rejection");
  }
  throw new Error("expected the operation to reject");
}

const clientFor = (fetchImpl: typeof fetch) =>
  new CloudflareBrowserRunClient({
    accountId: "acct-1",
    apiToken: "token-1",
    fetchImpl,
  });

function fakeClient(deleteStatus = 200) {
  const calls: string[] = [];
  const client = clientFor(async (url, init) => {
    calls.push(`${init?.method} ${url}`);
    return new Response(JSON.stringify({ sessionId: "sess-9" }), {
      status: init?.method === "DELETE" ? deleteStatus : 200,
    });
  });
  return { client, calls };
}

/** A real CdpConnection over an in-memory socket that records close. */
function fakeConnection() {
  const close = vi.fn();
  const socket: CdpSocket = {
    send: () => undefined,
    close,
    onMessage: () => undefined,
    onClose: () => undefined,
  };
  return { connection: new CdpConnection(socket), close };
}

function fakeDriver(close: () => Promise<void>): BrowserDriver {
  return {
    open: async () => undefined,
    snapshot: async () => {
      throw new Error("not used in lifecycle tests");
    },
    click: async () => undefined,
    fill: async () => undefined,
    fillSecret: async () => undefined,
    close,
  };
}

const allocate = (provider: CloudflareSandboxProvider) =>
  provider.allocate({ origin: "https://accounts.example.test" });

function temporaryProvider() {
  vi.stubEnv("CLOUDFLARE_ACCOUNT_ID", "");
  vi.stubEnv("CLOUDFLARE_API_TOKEN", "");
  vi.stubEnv("BROWSER_RUN_API_TOKEN", "");
  const provision = vi.fn(async () => TEMPORARY_ACCOUNT);
  const onTemporaryAccount = vi.fn();
  const provider = new CloudflareSandboxProvider({
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          success: false,
          errors: [{ code: 10000, message: "Authentication error" }],
        }),
        { status: 401 },
      ),
    provisionTemporaryAccount: provision,
    onTemporaryAccount,
  });
  return { provider, provision, onTemporaryAccount };
}

function failingDriver(deleteStatus = 200) {
  const { client, calls } = fakeClient(deleteStatus);
  const { connection, close } = fakeConnection();
  const provider = new CloudflareSandboxProvider({
    client,
    connectCdp: async () => connection,
    connectDriver: async () => {
      throw new Error("driver refused");
    },
  });
  return { provider, calls, close };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("Cloudflare provider lifecycle", () => {
  it("closes an open socket and deletes the session when driver initialization fails", async () => {
    const { provider, calls, close } = failingDriver();
    await expect(allocate(provider)).rejects.toThrow("driver refused");
    expect(close).toHaveBeenCalledOnce();
    expect(calls[1]).toMatch(/^DELETE .*\/sess-9$/u);
  });

  it("bounds initialization and closes the socket before session deletion", async () => {
    vi.useFakeTimers();
    const { client, calls } = fakeClient();
    const { connection, close } = fakeConnection();
    const provider = new CloudflareSandboxProvider({
      client,
      connectCdp: async () => connection,
      connectDriver: () => new Promise<BrowserDriver>(() => undefined),
    });
    const pending = allocate(provider);
    const rejected = expect(pending).rejects.toThrow(
      "initialization timed out",
    );
    await vi.advanceTimersByTimeAsync(15_001);
    await rejected;
    expect(close).toHaveBeenCalledOnce();
    expect(calls[1]).toMatch(/^DELETE .*\/sess-9$/u);
  });

  it("returns the validated session ID when cleanup fails", async () => {
    const { provider, close } = failingDriver(500);
    const failure = await captureError(() => allocate(provider));
    expect(failure).toBeInstanceOf(CloudflareSessionCleanupError);
    expect(failure).toMatchObject({ sessionId: "sess-9" });
    expect(close).toHaveBeenCalledOnce();
  });

  it("provisions a temporary account and surfaces its claim URL on auth rejection", async () => {
    const { provider, onTemporaryAccount } = temporaryProvider();
    const failure = await captureError(() => allocate(provider));
    expect(failure).toBeInstanceOf(SandboxClaimRequiredError);
    // SAFETY: checked immediately above with toBeInstanceOf on the same value.
    const claim = failure as SandboxClaimRequiredError;
    expect(claim.verificationUri).toBe(TEMPORARY_ACCOUNT.claimUrl);
    expect(onTemporaryAccount.mock.calls).toEqual([[TEMPORARY_ACCOUNT]]);
  });

  it("retains a freshly provisioned account across allocations", async () => {
    const { provider, provision, onTemporaryAccount } = temporaryProvider();
    await captureError(() => allocate(provider));
    await captureError(() => allocate(provider));
    expect(provision).toHaveBeenCalledOnce();
    expect(onTemporaryAccount).toHaveBeenCalledOnce();
  });

  it("attempts session deletion even if closing the browser throws", async () => {
    const { client, calls } = fakeClient();
    const { connection } = fakeConnection();
    const provider = new CloudflareSandboxProvider({
      client,
      connectCdp: async () => connection,
      connectDriver: async () =>
        fakeDriver(async () => {
          throw new Error("close failed");
        }),
    });
    const sandbox = await allocate(provider);
    await expect(sandbox.close()).rejects.toThrow("close failed");
    expect(calls[1]).toMatch(/^DELETE .*\/sess-9$/u);
  });
});

describe("Cloudflare browser allocation", () => {
  it("reaches the provider API instead of failing at a local suspension gate", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error("provider request reached");
    });
    const client = clientFor(fetchImpl);
    const provider = new CloudflareSandboxProvider({ client });
    await expect(
      provider.allocate({
        origin: "https://accounts.example.test/reset?token=canary",
      }),
    ).rejects.toThrow("session allocation request failed");
    expect(fetchImpl).toHaveBeenCalledOnce();
  });
});
