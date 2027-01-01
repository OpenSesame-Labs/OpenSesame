import { describe, expect, it, vi } from "vitest";
import { target } from "./native-mcp-oauth-fixtures.test-helper.js";
import { nativeMcpOAuthFetch } from "./native-mcp-oauth-http.js";
import { deleteNativeMcpRegistration } from "./native-mcp-registration-cleanup.js";

function capture(
  ordinary: typeof fetch,
  signal = new AbortController().signal,
  settle?: typeof fetch,
) {
  return nativeMcpOAuthFetch(target, ordinary, signal, () => undefined, settle);
}

describe("public MCP OAuth captured transport", () => {
  it("uses the settlement port exclusively for credential-issuing posts", async () => {
    const ordinary = vi.fn(async () => new Response("{}"));
    const settle = vi.fn(async () => new Response("{}"));
    const admitted = capture(ordinary, undefined, settle);
    await admitted(target.metadata.discoveryUrl ?? "");
    await admitted(target.metadata.registrationEndpoint ?? "", {
      method: "POST",
    });
    await admitted(target.metadata.tokenEndpoint, { method: "POST" });
    await admitted(target.metadata.revocationEndpoint ?? "", {
      method: "POST",
    });
    expect(ordinary).toHaveBeenCalledTimes(2);
    expect(settle).toHaveBeenCalledTimes(2);
  });

  it("retains a late minted response for compensation while refusing every subsequent call", async () => {
    const lifetime = new AbortController();
    let current = true;
    const settle = vi.fn(
      async (_input: RequestInfo | URL, init?: RequestInit) => {
        lifetime.abort();
        current = false;
        expect(init?.signal?.aborted).toBe(false);
        return new Response(
          JSON.stringify({ access_token: "issued-after-disable" }),
        );
      },
    );
    const ordinary = vi.fn(async () => new Response("{}"));
    const admitted = nativeMcpOAuthFetch(
      target,
      ordinary,
      lifetime.signal,
      () => {
        if (!current) throw new Error("disposed lease");
      },
      settle,
    );
    const result = await admitted(target.metadata.tokenEndpoint, {
      method: "POST",
    });
    expect(await result.json()).toEqual({
      access_token: "issued-after-disable",
    });
    await expect(
      admitted(target.metadata.tokenEndpoint, { method: "POST" }),
    ).rejects.toThrow();
    expect(settle).toHaveBeenCalledTimes(1);
    expect(ordinary).not.toHaveBeenCalled();
  });

  it("rejects a late ordinary response and aborts its captured request", async () => {
    const lifetime = new AbortController();
    const ordinary = vi.fn(
      async (_input: RequestInfo | URL, init?: RequestInit) => {
        lifetime.abort();
        expect(init?.signal?.aborted).toBe(true);
        return new Response("{}");
      },
    );
    const admitted = capture(ordinary, lifetime.signal);
    await expect(
      admitted(target.metadata.discoveryUrl ?? ""),
    ).rejects.toMatchObject({ code: "disposed" });
  });

  it("refuses unrelated destinations, bearer headers and redirected responses", async () => {
    const ordinary = vi.fn(
      async () =>
        new Response(null, {
          status: 302,
          headers: { location: "https://other.example.org" },
        }),
    );
    const admitted = capture(ordinary);
    await expect(
      admitted("https://other.example.org/token", { method: "POST" }),
    ).rejects.toThrow();
    await expect(
      admitted(target.metadata.tokenEndpoint, {
        method: "POST",
        headers: { authorization: "Bearer private" },
      }),
    ).rejects.toThrow();
    expect(ordinary).not.toHaveBeenCalled();
    await expect(
      admitted(target.metadata.discoveryUrl ?? ""),
    ).rejects.toMatchObject({ code: "metadata" });
  });

  it("bounds streamed OAuth JSON before any SDK parse", async () => {
    const ordinary = vi.fn(
      async () => new Response("x".repeat(256 * 1024 + 1)),
    );
    const admitted = capture(ordinary);
    await expect(
      admitted(target.metadata.discoveryUrl ?? ""),
    ).rejects.toMatchObject({ code: "metadata" });
  });
});

const client = {
  client_id: "issued-client",
  registration_client_uri:
    "https://express-mcp-service.adobe.io/register/issued-client",
  registration_access_token: "private-management-token",
};
function managementPort(status = 204) {
  return {
    fetch: vi.fn(async () => new Response(null, { status })),
    assertCurrent: () => undefined,
  };
}

describe("actual RFC7592 registration cleanup", () => {
  it.each([204, 404, 410])(
    "deletes only the returned management URI and handles idempotent status %i",
    async (status) => {
      const fetch = vi.fn(
        async (input: RequestInfo | URL, init?: RequestInit) => {
          const request = new Request(input, init);
          expect(request.url).toBe(client.registration_client_uri);
          expect(request.method).toBe("DELETE");
          expect(request.credentials).toBe("omit");
          expect(request.redirect).toBe("manual");
          expect(request.headers.get("authorization")).toBe(
            "Bearer private-management-token",
          );
          return new Response(null, { status });
        },
      );
      expect(
        await deleteNativeMcpRegistration(target, client, {
          fetch,
          assertCurrent: () => undefined,
        }),
      ).toBe(true);
      expect(fetch).toHaveBeenCalledTimes(1);
    },
  );
  it.each([
    "https://other.example.org/register/client",
    "https://express-mcp-service.adobe.io/token/client",
    "https://express-mcp-service.adobe.io/register-other/client",
  ])(
    "refuses server-announced URI outside the pinned DCR path %s",
    async (registration_client_uri) => {
      const port = managementPort();
      await expect(
        deleteNativeMcpRegistration(
          target,
          { ...client, registration_client_uri },
          port,
        ),
      ).rejects.toThrow();
      expect(port.fetch).not.toHaveBeenCalled();
    },
  );
  it("deletes a DCR fallback registration on a compiled CIMD route", async () => {
    const port = managementPort();
    expect(
      await deleteNativeMcpRegistration(
        {
          ...target,
          registration: "cimd",
          clientMetadataUrl:
            "https://self-host.example.org/auth/native-client.json",
        },
        client,
        port,
      ),
    ).toBe(true);
    expect(port.fetch).toHaveBeenCalledTimes(1);
  });
  it("does not invent deletion when the provider returned no management receipt", async () => {
    const port = managementPort();
    expect(
      await deleteNativeMcpRegistration(
        target,
        { client_id: "public-client" },
        port,
      ),
    ).toBe(false);
    expect(port.fetch).not.toHaveBeenCalled();
  });
  it("retains a failed deletion as unresolved rather than pretending cleanup succeeded", async () => {
    await expect(
      deleteNativeMcpRegistration(target, client, managementPort(503)),
    ).rejects.toMatchObject({ code: "authorization" });
  });
});
