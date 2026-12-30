/** @vitest-environment jsdom */

import { connectionPort } from "@opensesame/app-core/lib/live/connection-port.js";
import {
  nativeBridgeStore,
  resetNativeBridgeForTest,
} from "@opensesame/app-core/lib/native-bridge.js";
import { nativeProviderTransport } from "@opensesame/app-core/lib/native-connector-transport.js";
import { sealTestVault } from "@opensesame/app-core/lib/vault/passkey.test-support.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import { act } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installWindowBridge } from "../../sections/connections/connect/window-bridge.test-support.js";
import { createActivation } from "../activation.js";
import { createTestContext } from "../test-context.js";
import {
  closeGenuineRuntimeFixture,
  genuineRuntimeFixture,
} from "./genuine-runtime.test-support.js";
import { bindNativeRuntime, bindProviderRuntime } from "./native-runtime.js";
import { bindSessionConnections } from "./session-connections-runtime.js";

const releases: (() => void)[] = [];
afterEach(async () => {
  for (const release of releases.splice(0).reverse()) release();
  await closeGenuineRuntimeFixture();
  resetNativeBridgeForTest();
  vi.restoreAllMocks();
});

function activate(bind = bindProviderRuntime, ctx = createTestContext().ctx) {
  const activation = createActivation(ctx, "connectors.external");
  releases.push(activation.dispose);
  bind(ctx, activation);
  return activation;
}

// Session lending lasts only as long as the owning activation (ADR 0196).
function lendConnections() {
  return activate((_, activation) => bindSessionConnections(activation));
}

it("gives each genuine session a new transport and never revives an old handle", async () => {
  activate();
  expect(() => nativeProviderTransport()).toThrow();
  await sealTestVault(vaultStore);
  const first = nativeProviderTransport();
  first.assertCurrent();
  vaultStore.lock();
  await vaultStore.createGuest();
  expect(() => nativeProviderTransport()).toThrow();
  expect(() => first.assertCurrent()).toThrow();
  vaultStore.lock();
  vaultStore.loadActiveProjectScope();
  await vaultStore.unlockWithPasskey();
  const second = nativeProviderTransport();
  expect(second).not.toBe(first);
  second.assertCurrent();
  expect(first.signal?.aborted).toBe(true);
  expect(() => first.assertCurrent()).toThrow();
});

describe("the session connection port", () => {
  beforeEach(genuineRuntimeFixture);
  it("is bound while the capability is active, and gone when it is disposed", () => {
    expect(connectionPort()).toBeNull();
    const activation = lendConnections();
    expect(connectionPort()).not.toBeNull();
    expect(connectionPort()?.list()).toEqual([]);
    activation.dispose();
    expect(connectionPort()).toBeNull();
  });

  it("is part of what the provider runtime binds", () => {
    const activation = activate();
    expect(connectionPort()).not.toBeNull();
    activation.dispose();
    expect(connectionPort()).toBeNull();
  });

  it("belongs to the activation that made it: a newer one is not released by an older", () => {
    const older = lendConnections();
    const theirs = connectionPort();
    const newer = lendConnections();
    expect(connectionPort()).not.toBe(theirs);
    older.dispose();
    expect(connectionPort()).not.toBeNull();
    newer.dispose();
    expect(connectionPort()).toBeNull();
  });
});

const TOKEN_BODY = "grant_type=authorization_code&code=fixture-code";
const exchange = () =>
  new Request("https://zoom.us/oauth/token", {
    method: "POST",
    headers: {
      authorization: "Basic Zml4dHVyZTpzZWNyZXQ=",
      "content-type": "application/x-www-form-urlencoded",
    },
    body: TOKEN_BODY,
  });

/** A registered OAuth application's token endpoint that refuses web pages (ADR 0218). */
describe("a token exchange at a host the bridge holds", () => {
  beforeEach(genuineRuntimeFixture);

  async function route(
    kind: "fetch" | "settleCredentialMutation",
    granted: string,
  ) {
    const { ctx } = createTestContext();
    const decide = vi.spyOn(ctx.egress, "decide");
    const direct = vi.fn<typeof ctx.egress.fetch>(async () =>
      Response.json({ access_token: "direct" }),
    );
    const relay = installWindowBridge({
      granted: [granted],
      onFetch: () => ({
        status: 200,
        headers: [["content-type", "application/json"]],
        body: '{"access_token":"issued","token_type":"bearer","expires_in":3600}',
      }),
    });
    releases.push(relay.remove);
    activate(bindNativeRuntime, {
      ...ctx,
      egress: { ...ctx.egress, fetch: direct },
    });
    await act(async () => {
      await new Promise<void>((resolve) => {
        const check = () => {
          if (nativeBridgeStore.getSnapshot().present) resolve();
        };
        releases.push(nativeBridgeStore.subscribe(check));
        window.dispatchEvent(new Event("focus"));
        check();
      });
    });
    expect(nativeBridgeStore.getSnapshot().present).toBe(true);
    const send = nativeProviderTransport()[kind];
    if (!send) throw new Error("Missing transport fixture");
    const response = await send(exchange());
    const fetched = relay.heard.flatMap((request) =>
      request.op === "fetch" ? [request.request] : [],
    );
    return { response, fetched, direct, decide };
  }
  const methods = ["fetch", "settleCredentialMutation"] as const;
  it.each(methods)(
    "is carried by the bridge in %s, after the operator's egress decision, and never sent by the page",
    async (kind) => {
      const { response, fetched, direct, decide } = await route(
        kind,
        "zoom.us",
      );
      expect(await response.json()).toMatchObject({ access_token: "issued" });
      expect(fetched).toHaveLength(1);
      expect(fetched[0]).toMatchObject({
        providerId: "zoom",
        url: "https://zoom.us/oauth/token",
        method: "POST",
        body: TOKEN_BODY,
      });
      expect(fetched[0]?.headers).toContainEqual([
        "authorization",
        "Basic Zml4dHVyZTpzZWNyZXQ=",
      ]);
      expect(direct).not.toHaveBeenCalled();
      expect(decide).toHaveBeenCalled();
    },
  );
  it.each(methods)(
    "stays a direct call in %s when the bridge does not hold the host",
    async (kind) => {
      const { direct, fetched } = await route(kind, "api.zoom.us");
      expect(direct).toHaveBeenCalledTimes(1);
      expect(fetched).toEqual([]);
    },
  );
});
