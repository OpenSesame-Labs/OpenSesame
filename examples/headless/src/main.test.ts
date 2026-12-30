import { readFileSync } from "node:fs";
import { overlapCast } from "@opensesame/os-domain";
import { assertSourceOrder } from "@opensesame/testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createMockFetch, runHeadlessDeviceLogin } from "./main.js";

const ISSUER = "http://127.0.0.1:8788";
const sleep = async () => undefined;

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function deviceFlowFetch(
  userCode: string,
  accessToken?: string,
  issuer = ISSUER,
) {
  const seen: Array<{ url: string; body: string | undefined }> = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input);
    seen.push({ url, body: init?.body?.toString() });
    if (url.includes("openid-configuration")) {
      return Response.json({
        issuer,
        authorization_endpoint: `${issuer}/auth`,
        jwks_uri: `${issuer}/jwks`,
        token_endpoint: `${issuer}/token`,
        device_authorization_endpoint: `${issuer}/device`,
      });
    }
    if (url.endsWith("/device") && init?.method === "POST") {
      return Response.json({
        device_code:
          accessToken === undefined ? "secret-device-code" : "DO_NOT_PRINT",
        user_code: userCode,
        verification_uri: "http://127.0.0.1:5173/device",
        expires_in: 600,
        interval: 1,
      });
    }
    if (url.endsWith("/token") && accessToken !== undefined) {
      return Response.json({ access_token: accessToken, token_type: "Bearer" });
    }
    throw new Error(`unexpected ${url}`);
  };
  return { fetchImpl, seen };
}

async function checkMockLogin() {
  vi.stubEnv("MOCK_DEVICE_FLOW", "1");
  const result = await runHeadlessDeviceLogin({ sleep });
  expect(result.userCode).toBe("HEAD-LESS");
  expect(result.accessTokenPresent).toBe(true);
}

describe("createMockFetch", () => {
  it("serves a discovery document pointing at the issuer endpoints", async () => {
    const mockFetch = createMockFetch();
    const res = await mockFetch(`${ISSUER}/.well-known/openid-configuration`);
    const doc = overlapCast(await res.json());
    expect(doc.issuer).toBe(ISSUER);
    expect(doc.device_authorization_endpoint).toBe(`${ISSUER}/device`);
    expect(doc.token_endpoint).toBe(`${ISSUER}/token`);
  });

  it("issues a device authorization with the demo user code", async () => {
    const mockFetch = createMockFetch();
    const res = await mockFetch(`${ISSUER}/device`, { method: "POST" });
    const body = overlapCast(await res.json());
    expect(body.user_code).toBe("HEAD-LESS");
    expect(body.device_code).toBe("DO_NOT_PRINT");
    expect(body.expires_in).toBe(600);
  });

  it("answers pending on the first token poll and success on the second", async () => {
    const mockFetch = createMockFetch();
    const first = await mockFetch(`${ISSUER}/token`, { method: "POST" });
    expect(first.status).toBe(400);
    expect(overlapCast(await first.json()).error).toBe("authorization_pending");
    const second = await mockFetch(`${ISSUER}/token`, { method: "POST" });
    const tokens = overlapCast(await second.json());
    expect(tokens.access_token).toBe("mock-access");
    expect(tokens.token_type).toBe("Bearer");
  });

  it.each([
    ["rejects requests to URLs the flow never makes", "userinfo"],
    ["ignores non-POST calls to the device endpoint", "device"],
  ])("%s", async (_, path) => {
    await expect(createMockFetch()(`${ISSUER}/${path}`)).rejects.toThrow(
      /unexpected/,
    );
  });
});

describe("runHeadlessDeviceLogin", () => {
  it(
    "completes mock device login without printing device_code",
    checkMockLogin,
  );

  it("falls back to the built-in mock fetch and default sleep", async () => {
    vi.useFakeTimers();
    vi.stubEnv("MOCK_DEVICE_FLOW", "1");
    const writes = vi.spyOn(process.stdout, "write").mockReturnValue(true);

    const pending = runHeadlessDeviceLogin();
    // The mock polls once as pending; the default sleep waits one clamped
    // interval (5s floor) before the successful poll.
    await vi.advanceTimersByTimeAsync(5_000);
    const result = await pending;

    expect(result).toEqual({
      userCode: "HEAD-LESS",
      accessTokenPresent: true,
    });
    const output = writes.mock.calls.map(([chunk]) => String(chunk)).join("");
    expect(output).toContain("Waiting for approval");
    expect(output).toContain("Device login complete");
    expect(output).not.toContain("DO_NOT_PRINT");
  });

  it("uses the global fetch when the mock flow is not enabled", async () => {
    vi.stubEnv("MOCK_DEVICE_FLOW", undefined);
    const fetchSpy = vi.fn().mockRejectedValue(new Error("offline"));
    vi.stubGlobal("fetch", fetchSpy);
    await expect(runHeadlessDeviceLogin({ sleep })).rejects.toThrow("offline");
    expect(fetchSpy).toHaveBeenCalledWith(
      `${ISSUER}/.well-known/openid-configuration`,
    );
  });

  it("honors OPENSESAME_ISSUER and OPENSESAME_CLIENT_ID from the environment", async () => {
    const issuer = "http://127.0.0.1:9999";
    vi.stubEnv("OPENSESAME_ISSUER", issuer);
    vi.stubEnv("OPENSESAME_CLIENT_ID", "custom-client");
    vi.resetModules();
    const { fetchImpl, seen } = deviceFlowFetch("CUST-OM01", "tok", issuer);
    const fresh = await import("./main.js");
    const result = await fresh.runHeadlessDeviceLogin({ fetchImpl, sleep });
    expect(result.userCode).toBe("CUST-OM01");
    expect(seen[0]?.url).toBe(`${issuer}/.well-known/openid-configuration`);
    expect(seen[1]?.body).toContain("client_id=custom-client");
  });

  it.each([
    ["would print the device code marker", "DO_NOT_PRINT"],
    ["name the device_code field", "enter-device_code-here"],
  ])("refuses to continue when instructions %s", async (_, code) => {
    const { fetchImpl } = deviceFlowFetch(code);
    await expect(runHeadlessDeviceLogin({ fetchImpl, sleep })).rejects.toThrow(
      "device_code leaked into user instructions",
    );
  });

  it("reports a missing access token as absent", async () => {
    const { fetchImpl } = deviceFlowFetch("NO-TOKEN1", "");
    const result = await runHeadlessDeviceLogin({ fetchImpl, sleep });
    expect(result.userCode).toBe("NO-TOKEN1");
    expect(result.accessTokenPresent).toBe(false);
  });
});

describe("PACT — example-headless", () => {
  const source = () =>
    readFileSync(new URL("./main.ts", import.meta.url), "utf8");
  it(
    "property: mock device login completes with a user code only",
    checkMockLogin,
  );

  it("adversarial: instructions refuse to print device_code", () => {
    assertSourceOrder(source(), [
      "client.formatInstructions(start)",
      'instructions.includes("DO_NOT_PRINT")',
      "/device_code/iu.test(instructions)",
      'throw new Error("device_code leaked into user instructions")',
    ]);
  });

  it("chaos: expires_in of 0 must not be treated as a default spin", () => {
    const src = readFileSync(
      new URL("../../../packages/sdk-cli/src/device-flow.ts", import.meta.url),
      "utf8",
    );
    expect(src).toContain("data.expires_in < 0");
  });

  it("contract: mock device payload uses DO_NOT_PRINT as the device_code", () => {
    const src = source();
    expect(src).toContain('device_code: "DO_NOT_PRINT"');
    expect(src).toContain('user_code: "HEAD-LESS"');
  });
});
