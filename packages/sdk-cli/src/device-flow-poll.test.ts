import type { BoundaryValue, JsonObject } from "@opensesame/os-domain";
import { describe, expect, it, vi } from "vitest";
import {
  DeviceFlowClient,
  type DeviceFlowClientConfig,
  redactSecrets,
} from "./device-flow.js";

const ISSUER = "http://127.0.0.1:8788";

function discoveryDoc() {
  return {
    issuer: ISSUER,
    authorization_endpoint: `${ISSUER}/auth`,
    token_endpoint: `${ISSUER}/token`,
    device_authorization_endpoint: `${ISSUER}/device`,
  };
}

function deviceResponse(overrides: JsonObject = {}) {
  return {
    device_code: "dc",
    user_code: "ABCD-EFGH",
    verification_uri: `${ISSUER}/activate`,
    expires_in: 600,
    interval: 1,
    ...overrides,
  };
}

type Handlers = {
  discovery?: Response | (() => Response);
  device?: Response | (() => Response);
  token?: Response | (() => Response);
};

function fetchWith(handlers: Handlers, seen?: RequestInit[]): typeof fetch {
  return vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    if (init) seen?.push(init);
    const url = String(input);
    const pick = (v: Response | (() => Response) | undefined): Response => {
      if (!v) throw new Error(`unexpected ${url}`);
      return v instanceof Response ? v : v();
    };
    if (url.includes("openid-configuration")) return pick(handlers.discovery);
    if (url.endsWith("/device")) return pick(handlers.device);
    if (url.endsWith("/token")) return pick(handlers.token);
    throw new Error(`unexpected ${url}`);
  });
}

function json(body: BoundaryValue, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

function clientWith(
  fetchImpl: typeof fetch,
  extra: Pick<DeviceFlowClientConfig, "signal"> = {},
) {
  return new DeviceFlowClient({
    issuer: ISSUER,
    clientId: "cli",
    fetchImpl,
    sleep: async () => undefined,
    ...extra,
  });
}

function pollingFetch(
  token: NonNullable<Handlers["token"]>,
  seen?: RequestInit[],
) {
  return fetchWith(
    { discovery: json(discoveryDoc()), device: json(deviceResponse()), token },
    seen,
  );
}

async function startedClient(token: Response) {
  const client = clientWith(pollingFetch(token));
  await client.start();
  return client;
}

describe("DeviceFlowClient discovery and start failures", () => {
  it("surfaces a discovery failure with the status", async () => {
    const c = clientWith(fetchWith({ discovery: json({}, 500) }));
    await expect(c.start()).rejects.toThrow(/discovery failed: 500/u);
  });

  it("refuses an issuer that does not advertise a device endpoint", async () => {
    const { device_authorization_endpoint: _endpoint, ...doc } = discoveryDoc();
    const c = clientWith(fetchWith({ discovery: json(doc) }));
    await expect(c.start()).rejects.toThrow(/device_authorization_endpoint/u);
  });

  it("surfaces a device-authorize failure with the status", async () => {
    const c = clientWith(
      fetchWith({ discovery: json(discoveryDoc()), device: json({}, 400) }),
    );
    await expect(c.start()).rejects.toThrow(/device authorize failed: 400/u);
  });

  it("refuses malformed device authorization data", async () => {
    const c = clientWith(
      fetchWith({
        discovery: json(discoveryDoc()),
        device: json(deviceResponse({ expires_in: "600" })),
      }),
    );
    await expect(c.start()).rejects.toThrow(/response was invalid/u);
  });
});

describe("DeviceFlowClient pollOnce", () => {
  it("refuses to poll before the flow has started", async () => {
    const c = clientWith(fetchWith({}));
    await expect(c.pollOnce()).rejects.toThrow(/not started/u);
  });

  it("maps access_denied and expired_token without touching the interval", async () => {
    for (const error of ["access_denied", "expired_token"] as const) {
      const c = await startedClient(json({ error }, 400));
      const result = await c.pollOnce();
      expect(result).toEqual({ status: error });
    }
  });

  it("returns the description when the server supplies one", async () => {
    const c = await startedClient(
      json(
        { error: "invalid_grant", error_description: "code already used" },
        400,
      ),
    );
    await expect(c.pollOnce()).resolves.toEqual({
      status: "error",
      error: "invalid_grant",
      description: "code already used",
    });
  });

  it("omits the description when the server supplies none", async () => {
    const c = await startedClient(
      json({ error: "temporarily_unavailable" }, 400),
    );
    await expect(c.pollOnce()).resolves.toEqual({
      status: "error",
      error: "temporarily_unavailable",
    });
  });

  it("reports an unknown error when the body carries no error field", async () => {
    const c = await startedClient(json({}, 500));
    await expect(c.pollOnce()).resolves.toEqual({
      status: "error",
      error: "unknown",
    });
  });
});

describe("DeviceFlowClient pollUntilComplete", () => {
  it("throws access_denied when the user refuses", async () => {
    const c = await startedClient(json({ error: "access_denied" }, 400));
    await expect(c.pollUntilComplete()).rejects.toThrow(/access_denied/u);
  });

  it("throws expired_token when the server retires the code", async () => {
    const c = await startedClient(json({ error: "expired_token" }, 400));
    await expect(c.pollUntilComplete()).rejects.toThrow(/expired_token/u);
  });

  it("throws the server's description on a bare error", async () => {
    const c = await startedClient(
      json({ error: "invalid_grant", error_description: "used" }, 400),
    );
    await expect(c.pollUntilComplete()).rejects.toThrow(/^used$/u);
  });

  it("stops when the caller aborts", async () => {
    const controller = new AbortController();
    const fetchImpl = pollingFetch(() => {
      controller.abort();
      return json({ error: "authorization_pending" }, 400);
    });
    const c = clientWith(fetchImpl, { signal: controller.signal });
    await c.start();
    await expect(c.pollUntilComplete()).rejects.toThrow(/aborted/u);
  });

  it("threads the caller's abort signal into every request", async () => {
    const seen: RequestInit[] = [];
    const controller = new AbortController();
    const fetchImpl = pollingFetch(
      json({ access_token: "at", token_type: "Bearer" }),
      seen,
    );
    const c = clientWith(fetchImpl, { signal: controller.signal });
    await c.start();
    await c.pollOnce();
    // Discovery is a GET with no init; the device and token POSTs carry the signal.
    const posts = seen.filter((init) => init.method === "POST");
    expect(posts).toHaveLength(2);
    for (const init of posts) {
      expect(init.signal).toBe(controller.signal);
    }
  });

  it("uses the default sleep when none is injected", async () => {
    vi.useFakeTimers();
    try {
      let polls = 0;
      const fetchImpl = pollingFetch(() => {
        polls += 1;
        return polls === 1
          ? json({ error: "authorization_pending" }, 400)
          : json({ access_token: "at", token_type: "Bearer" });
      });
      // No sleep injected: the client falls back to real timers, which the fake
      // clock stands in for here.
      const c = new DeviceFlowClient({
        issuer: ISSUER,
        clientId: "cli",
        fetchImpl,
      });
      await c.start();
      const done = c.pollUntilComplete();
      await vi.advanceTimersByTimeAsync(5_000);
      await expect(done).resolves.toMatchObject({ access_token: "at" });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("redactSecrets", () => {
  it("redacts secrets inside arrays", () => {
    const out = redactSecrets({
      attempts: [{ device_code: "dc" }, { user_code: "ABCD" }],
    });
    expect(out).toEqual({
      attempts: [{ device_code: "[redacted]" }, { user_code: "ABCD" }],
    });
  });

  it("redacts a complete verification link, which carries a bearer", () => {
    const out = redactSecrets({
      claimToken: "osc_clm_a.b",
      verificationUri: "https://app.example/claim",
      verificationUriComplete: "https://app.example/claim#token=osc_clm_a.b",
      nested: { verification_uri_complete: "https://x/?user_code=ABCD" },
    });
    expect(out).toEqual({
      claimToken: "[redacted]",
      verificationUri: "https://app.example/claim",
      verificationUriComplete: "[redacted]",
      nested: { verification_uri_complete: "[redacted]" },
    });
    expect(JSON.stringify(out)).not.toContain("osc_clm_a.b");
  });

  it("passes scalars through untouched", () => {
    expect(redactSecrets("plain")).toBe("plain");
    expect(redactSecrets(42)).toBe(42);
    expect(redactSecrets(null)).toBeNull();
  });
});
