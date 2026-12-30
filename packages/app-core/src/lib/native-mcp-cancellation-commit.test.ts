import { describe, expect, it, onTestFinished, vi } from "vitest";
import { deferred } from "./kv.entry-lifecycle.test-support.js";
import { kvSeams } from "./kv.js";
import * as records from "./native-connector-store.js";
import * as transport from "./native-connector-transport.js";
import {
  beginNativeMcpAuthorization as begin,
  finishNativeMcpAuthorization as finish,
} from "./native-mcp-authorization.js";
import { createNativeMcpConnectorDriver } from "./native-mcp-connectors.js";
import * as mcp from "./native-mcp-connectors.test-support.js";
import { MCP_CLASSIFICATION } from "./native-mcp-profile.js";
import { requireNativeMcpRecord } from "./native-mcp-records.js";
import { verifyNativeMcpConnector as verify } from "./native-mcp-verification.js";
import { bindNativeOAuthBrowserPort } from "./native-oauth-browser-port.js";
import { nativeOAuthGuard } from "./native-oauth-session.js";

mcp.installNativeMcpConnectorTests();
const fixture = mcp.mcpConnectorFixture;

const state = (id: string) => requireNativeMcpRecord(id).privateState;

function callback(id: string) {
  const pending = state(id).pending.user;
  if (!pending) throw new Error("Missing sealed consent");
  return `?native_state=${pending.state}&native_code=actual-provider-code`;
}

it.each(["authorize", "verify"] as const)(
  "rejects %s activation cancelled while its final durable commit is staged",
  async (mode) => {
    const { id, disable } = await fixture();
    await begin(id);
    const query = callback(id);
    if (mode === "verify") await finish(query);
    const previous = records.readNativeConnector(id);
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
      const attempt = mode === "verify" ? verify(id) : finish(query);
      const rejected = expect(attempt).rejects.toThrow(
        "Disposed connector activation",
      );
      await reached;
      disable();
      resume();
      await rejected;
      const saved = records.readNativeConnector(id);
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
    const { id, requests } = await fixture();
    const cancel = vi
      .fn<() => Promise<never>>()
      .mockRejectedValue(new Error("Sign-in cancelled"));
    popup(cancel);

    for (let attempt = 0; attempt < 2; attempt++) {
      await expect(begin(id)).rejects.toThrow("Sign-in cancelled");
      expect(state(id).pending).toEqual({});
    }
    expect(cancel).toHaveBeenCalledTimes(2);
    expect(state(id).grants).toEqual({});
    expect(requests.some((request) => request.url.endsWith("/token"))).toBe(
      false,
    );
  });

  it("does not discard a consent that another attempt replaced", async () => {
    const { id } = await fixture();
    const replacement = "b".repeat(64);
    popup(async () => {
      const guard = nativeOAuthGuard(requireNativeMcpRecord(id));
      await records.updateNativeConnector(
        id,
        guard,
        MCP_CLASSIFICATION,
        (current) => {
          const pending = current.privateState.pending.user;
          if (!pending) throw new Error("Expected sealed consent");
          current.privateState.pending.user = {
            ...pending,
            state: replacement,
          };
          return current;
        },
      );
      throw new Error("Old popup cancelled");
    });

    await expect(begin(id)).rejects.toThrow("Old popup cancelled");
    expect(state(id).pending.user?.state).toBe(replacement);
  });
});

describe("MCP activated runtime boundaries", () => {
  it("does not let a retained old driver borrow a fresh connector activation", async () => {
    const old = await fixture();
    const current = transport.nativeProviderTransport();
    const driver = createNativeMcpConnectorDriver(current);
    old.disable();
    const freshFetch = vi.fn(async () => new Response("{}"));
    const release = transport.bindNativeProviderTransport({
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
    const { id, requests, navigate } = await fixture({ metadataFailure: true });
    await expect(begin(id)).rejects.toThrow();
    expect(requests.every((request) => request.method === "GET")).toBe(true);
    expect(state(id).recovery).toEqual([]);
    expect(records.readNativeConnector(id)?.status).toBe("configuration");
    expect(navigate).not.toHaveBeenCalled();
  });
});
