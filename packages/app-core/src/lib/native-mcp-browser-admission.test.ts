import { describe, expect, it, onTestFinished, vi } from "vitest";
import { readDeviceRows } from "./device-connector-records.js";
import { deferred } from "./kv.entry-lifecycle.test-support.js";
import { kvSeams } from "./kv.js";
import { nativeAnswers } from "./native-api.test-support.js";
import { bindNativeBrowserPolicyOrigin } from "./native-browser-policy.js";
import { removeNativeConnectorWithCleanup } from "./native-connector-lifecycle.js";
import {
  readNativeConnector,
  updateNativeConnector,
} from "./native-connector-store.js";
import {
  bindNativeProviderTransport,
  nativeProviderTransport,
} from "./native-connector-transport.js";
import {
  beginNativeMcpAuthorization,
  finishNativeMcpAuthorization,
} from "./native-mcp-authorization.js";
import {
  nativeMcpCompiledUnavailableReason,
  nativeMcpUnavailableReason,
} from "./native-mcp-availability.js";
import { configureNativeMcpConnector } from "./native-mcp-config.js";
import { createNativeMcpConnectorDriver } from "./native-mcp-connectors.js";
import {
  installNativeMcpConnectorTests,
  mcpConnectorFixture,
} from "./native-mcp-connectors.test-support.js";
import {
  invokeNativeMcpTool,
  listNativeMcpTools,
} from "./native-mcp-operations.js";
import { MCP_CLASSIFICATION } from "./native-mcp-profile.js";
import { requireNativeMcpRecord } from "./native-mcp-records.js";
import { verifyNativeMcpConnector } from "./native-mcp-verification.js";
import { bindNativeOAuthBrowserPort } from "./native-oauth-browser-port.js";
import { nativeOAuthGuard } from "./native-oauth-session.js";

const AUDITED_ORIGIN = "https://opensesame-labs.github.io";
installNativeMcpConnectorTests();

function callback(id: string, code = "fixture-code"): string {
  const pending = requireNativeMcpRecord(id).privateState.pending.user;
  if (!pending) throw new Error("Expected sealed fixture consent");
  return `?native_state=${pending.state}&native_code=${code}`;
}

describe("MCP browser admission before provider mutation", () => {
  it("seals consent before an approved browser auth round trip and completes it in the originating session", async () => {
    const context = await mcpConnectorFixture();
    let opened = 0;
    const release = bindNativeOAuthBrowserPort({
      redirectUri: "https://self-host.example.org/auth/native-connector.html",
      navigate: () => {
        throw new Error("The approved browser port owns this round trip");
      },
      scrubCallback: () => undefined,
      authorize: async (url, expected) => {
        opened++;
        const pending = requireNativeMcpRecord(context.id).privateState.pending
          .user;
        expect(pending.state).toBe(expected.state);
        expect(pending.expiresAt).toBe(expected.expiresAt);
        expect(new URL(url).searchParams.get("state")).toBe(expected.state);
        expect(
          context.requests.some((request) => request.url.includes("register")),
        ).toBe(true);
        return `?native_state=${expected.state}&native_code=fixture-returned-code`;
      },
    });
    try {
      await beginNativeMcpAuthorization(context.id);
      expect(opened).toBe(1);
      expect(readNativeConnector(context.id)?.status).toBe("connected");
      expect(requireNativeMcpRecord(context.id).privateState.pending).toEqual(
        {},
      );
      expect(context.methods).toContain("initialize");
      expect(context.methods).toContain("tools/list");
    } finally {
      release();
    }
  });
  it("blocks configuration before HTTP or saving a local record", async () => {
    const answers = nativeAnswers();
    await expect(
      configureNativeMcpConnector(
        {
          providerId: "adobe",
          displayName: "Adobe",
          method: "mcp",
          parameters: {},
          credentials: {},
          requestedScopes: {},
          targetIds: {},
        },
        answers.transport,
      ),
    ).rejects.toThrow(/required protocol header/);
    expect(answers.fetch).not.toHaveBeenCalled();
    expect(readDeviceRows()).toEqual([]);
  });

  it("keeps compiled support for cleanup while browser authorization is denied", () => {
    const driver = createNativeMcpConnectorDriver(nativeAnswers().transport);
    expect(nativeMcpCompiledUnavailableReason("adobe")).toBeNull();
    expect(nativeMcpUnavailableReason("adobe")).toMatch(
      /required protocol header/,
    );
    expect(driver.supports("adobe")).toBe(true);
    expect(driver.cleanup.cleanup).toBeTypeOf("function");
  });

  it("does not register a client or change a draft on a currently denied origin", async () => {
    const context = await mcpConnectorFixture();
    const before = requireNativeMcpRecord(context.id);
    const release = bindNativeBrowserPolicyOrigin(() => AUDITED_ORIGIN);
    try {
      await expect(beginNativeMcpAuthorization(context.id)).rejects.toThrow(
        /required protocol header/,
      );
      expect(context.requests).toEqual([]);
      expect(requireNativeMcpRecord(context.id)).toEqual(before);
    } finally {
      release();
    }
  });

  it("refuses callback exchange without consuming sealed consent or making a token request", async () => {
    const context = await mcpConnectorFixture();
    await beginNativeMcpAuthorization(context.id);
    const search = callback(context.id);
    const before = requireNativeMcpRecord(context.id);
    const requestCount = context.requests.length;
    const release = bindNativeBrowserPolicyOrigin(() => AUDITED_ORIGIN);
    try {
      await expect(finishNativeMcpAuthorization(search)).rejects.toThrow(
        /required protocol header/,
      );
      expect(requireNativeMcpRecord(context.id)).toEqual(before);
      expect(context.requests).toHaveLength(requestCount);
    } finally {
      release();
    }
  });

  it("blocks verification and tools while retaining the issued grant for actual cleanup", async () => {
    const context = await mcpConnectorFixture({ management: true });
    await beginNativeMcpAuthorization(context.id);
    await finishNativeMcpAuthorization(callback(context.id));
    const requestCount = context.requests.length;
    const release = bindNativeBrowserPolicyOrigin(() => AUDITED_ORIGIN);
    try {
      await expect(verifyNativeMcpConnector(context.id)).rejects.toThrow(
        /required protocol header/,
      );
      await expect(listNativeMcpTools(context.id)).rejects.toThrow(
        /required protocol header/,
      );
      await expect(
        invokeNativeMcpTool(context.id, "provider.search", { query: "test" }),
      ).rejects.toThrow(/required protocol header/);
      expect(context.requests).toHaveLength(requestCount);
      const outcome = await removeNativeConnectorWithCleanup(context.id);
      expect(outcome).toBeDefined();
      const cleanupRequests = context.requests.slice(requestCount);
      expect(
        cleanupRequests.some((request) => request.method === "DELETE"),
      ).toBe(true);
      expect(readDeviceRows()).toEqual([]);
    } finally {
      release();
    }
  });
});

const state = (id: string) => requireNativeMcpRecord(id).privateState;

it.each(["authorize", "verify"] as const)(
  "rejects %s activation cancelled while its final durable commit is staged",
  async (mode) => {
    const { id, disable } = await mcpConnectorFixture();
    await beginNativeMcpAuthorization(id);
    const query = callback(id, "actual-provider-code");
    if (mode === "verify") await finishNativeMcpAuthorization(query);
    const previous = readNativeConnector(id);
    const { promise: blocked, resolve: resume } = deferred();
    const { promise: reached, resolve: entered } = deferred();
    const write = vi.spyOn(kvSeams, "kvSetDurable");
    const original = write.getMockImplementation();
    if (!original) throw new Error("Missing durable fixture store");
    write.mockImplementation(async (key, value, beforeCommit) => {
      if (beforeCommit) {
        entered();
        await blocked;
        beforeCommit();
      }
      await original(key, value, beforeCommit);
    });
    try {
      const attempt =
        mode === "verify"
          ? verifyNativeMcpConnector(id)
          : finishNativeMcpAuthorization(query);
      const rejected = expect(attempt).rejects.toThrow(
        "Disposed connector activation",
      );
      await reached;
      disable();
      resume();
      await rejected;
      const saved = readNativeConnector(id);
      expect(saved?.verifiedAt).toBe(previous?.verifiedAt);
      if (mode === "authorize") {
        expect(saved?.status).toBe("cleanup");
        expect(saved?.grants).toEqual([]);
        expect(
          state(id).recovery.some((entry) => !!entry.grant?.accessToken),
        ).toBe(true);
      } else expect(saved?.status).toBe("connected");
    } finally {
      resume();
    }
  },
);

describe("MCP popup cancellation", () => {
  function popup(authorize: () => Promise<never>) {
    const release = bindNativeOAuthBrowserPort({
      redirectUri: "https://self-host.example.org/auth/native-connector.html",
      navigate: vi.fn(),
      scrubCallback: vi.fn(),
      authorize,
    });
    onTestFinished(release);
  }

  it("allows a fresh consent after cancellation without exchanging a token", async () => {
    const { id, requests } = await mcpConnectorFixture();
    const cancel = vi
      .fn<() => Promise<never>>()
      .mockRejectedValue(new Error("Sign-in cancelled"));
    popup(cancel);

    for (let attempt = 0; attempt < 2; attempt++) {
      await expect(beginNativeMcpAuthorization(id)).rejects.toThrow(
        "Sign-in cancelled",
      );
      expect(state(id).pending).toEqual({});
    }
    expect(cancel).toHaveBeenCalledTimes(2);
    expect(state(id).grants).toEqual({});
    expect(requests.some((request) => request.url.endsWith("/token"))).toBe(
      false,
    );
  });

  it("does not discard a consent that another attempt replaced", async () => {
    const { id } = await mcpConnectorFixture();
    const replacement = "b".repeat(64);
    popup(async () => {
      const guard = nativeOAuthGuard(requireNativeMcpRecord(id));
      await updateNativeConnector(id, guard, MCP_CLASSIFICATION, (current) => {
        const pending = current.privateState.pending.user;
        if (!pending) throw new Error("Expected sealed consent");
        current.privateState.pending.user = {
          ...pending,
          state: replacement,
        };
        return current;
      });
      throw new Error("Old popup cancelled");
    });

    await expect(beginNativeMcpAuthorization(id)).rejects.toThrow(
      "Old popup cancelled",
    );
    expect(state(id).pending.user?.state).toBe(replacement);
  });
});

describe("MCP activated runtime boundaries", () => {
  it("does not let a retained old driver borrow a fresh connector activation", async () => {
    const old = await mcpConnectorFixture();
    const current = nativeProviderTransport();
    const driver = createNativeMcpConnectorDriver(current);
    old.disable();
    const freshFetch = vi.fn(async () => new Response("{}"));
    const release = bindNativeProviderTransport({
      fetch: freshFetch,
      assertCurrent: () => undefined,
    });
    onTestFinished(release);

    await expect(driver.configure(old.draft)).rejects.toThrow();
    await expect(driver.verify(old.id)).rejects.toThrow();
    await expect(driver.authorize?.(old.id)).rejects.toThrow();
    await expect(driver.invoke(old.id, "mcp.tools.list", {})).rejects.toThrow();
    expect(old.requests).toHaveLength(0);
    expect(freshFetch).not.toHaveBeenCalled();
  });
  it("does not journal a fictitious DCR mutation when admission metadata failed before dispatch", async () => {
    const { id, requests, navigate } = await mcpConnectorFixture({
      metadataFailure: true,
    });
    await expect(beginNativeMcpAuthorization(id)).rejects.toThrow();
    expect(requests.every((request) => request.method === "GET")).toBe(true);
    expect(state(id).recovery).toEqual([]);
    expect(readNativeConnector(id)?.status).toBe("configuration");
    expect(navigate).not.toHaveBeenCalled();
  });
});
