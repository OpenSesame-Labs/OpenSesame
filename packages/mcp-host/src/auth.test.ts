import { ENDPOINTS, variableNames } from "@opensesame/os-domain";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  MCP_BEARER_PROFILE,
  assertBearerScheme,
  parseBearerAuthorization,
} from "./auth/bearer.js";
import {
  PROTECTED_RESOURCE_WELL_KNOWN,
  summarizeProtectedResource,
} from "./auth/protected-resource.js";
import {
  hostApiBase,
  hostAuthHeaders,
  isLoopbackBase,
  resetFetchForTests,
} from "./host-api.js";

describe("parseBearerAuthorization", () => {
  it("parses a well-formed Bearer header", () => {
    expect(parseBearerAuthorization("Bearer abc.def")).toEqual({
      scheme: "Bearer",
      token: "abc.def",
    });
  });

  it("trims surrounding whitespace on scheme and token", () => {
    expect(parseBearerAuthorization("Bearer   tok  ")).toEqual({
      scheme: "Bearer",
      token: "tok",
    });
  });

  it("returns null when there is no header at all", () => {
    expect(parseBearerAuthorization(undefined)).toBeNull();
    expect(parseBearerAuthorization("")).toBeNull();
  });

  it("returns null when scheme and token are not separated", () => {
    expect(parseBearerAuthorization("Bearer")).toBeNull();
  });

  it("returns null when the header starts with the separator", () => {
    expect(parseBearerAuthorization(" abc")).toBeNull();
  });

  it("returns null when the token part is empty", () => {
    expect(parseBearerAuthorization("Bearer   ")).toBeNull();
  });

  it("keeps everything after the first space as the token", () => {
    expect(parseBearerAuthorization("Basic dXNlcjpw")).toEqual({
      scheme: "Basic",
      token: "dXNlcjpw",
    });
  });
});

describe("assertBearerScheme", () => {
  it("accepts bearer in any case", () => {
    for (const scheme of ["bearer", "Bearer", "BEARER"]) {
      expect(() => assertBearerScheme(scheme)).not.toThrow();
    }
  });

  it("rejects any other scheme", () => {
    expect(() => assertBearerScheme("basic")).toThrow("bearer_scheme_required");
    expect(() => assertBearerScheme("dpop")).toThrow("bearer_scheme_required");
  });
});

describe("summarizeProtectedResource", () => {
  it("always reports Bearer acceptance and never invents a resource", () => {
    expect(MCP_BEARER_PROFILE).toBe("mcp-authorization-2026-07-28-bearer");
    expect(PROTECTED_RESOURCE_WELL_KNOWN).toBe(
      "/.well-known/oauth-protected-resource",
    );

    const notes = summarizeProtectedResource({
      resource: "https://host.example.test",
      authorization_servers: ["https://id.example.test"],
    });
    expect(notes).toEqual({
      profile: "oauth-bearer-rfc6750-v1",
      resource: "https://host.example.test",
      bearerAccepted: true,
      dpopAdvertised: false,
    });
  });

  it("advertises DPoP only when the gateway lists signing algorithms", () => {
    expect(
      summarizeProtectedResource({
        resource: "r",
        dpop_signing_alg_values_supported: ["ES256"],
      }).dpopAdvertised,
    ).toBe(true);
    expect(summarizeProtectedResource({ resource: "r" }).dpopAdvertised).toBe(
      false,
    );
  });

  it("tolerates a missing resource and a non-array authorization_servers", () => {
    const notes = summarizeProtectedResource({
      authorization_servers: "not-an-array",
    });
    expect(notes.resource).toBe("");
    expect(notes.bearerAccepted).toBe(true);
  });
});

describe("host-api fences not covered by the tool suite", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    resetFetchForTests();
  });
  it("treats an unparseable base as non-loopback", () => {
    expect(isLoopbackBase("not a url")).toBe(false);
  });

  for (const [name, url, token, message] of [
    [
      "refuses agent authority over plaintext http off loopback",
      "http://192.0.2.10:8787",
      "sess-1",
      "HTTPS or loopback",
    ],
    [
      "does not promote a native session into agent authority",
      "https://api.example.test",
      "sess-raw",
      "approved agent launch",
    ],
    [
      "refuses authenticated calls without an approved launch",
      "http://127.0.0.1:8787",
      undefined,
      "approved agent launch",
    ],
  ] as const) {
    it(name, async () => {
      vi.stubEnv("OPENSESAME_OPERATOR_TOKEN", undefined);
      vi.stubEnv("OPENSESAME_ACCESS_TOKEN", token);
      await expect(hostAuthHeaders(url)).rejects.toThrow(message);
    });
  }
  it("reads the Host API from the shared endpoint definition", () => {
    for (const name of variableNames(ENDPOINTS.host)) {
      vi.stubEnv(name, undefined);
    }
    expect(hostApiBase()).toBe(ENDPOINTS.host.default);

    vi.stubEnv(ENDPOINTS.host.aliases[0] ?? "", "http://127.0.0.1:9999");
    expect(hostApiBase()).toBe("http://127.0.0.1:9999");

    vi.stubEnv("OPENSESAME_HOST_API", "https://api.example.test");
    expect(hostApiBase()).toBe("https://api.example.test");
  });
});
