/** @vitest-environment jsdom */
import { kvDelete } from "@opensesame/app-core/lib/kv.js";
import * as ledger from "@opensesame/app-core/lib/web-push-ledger.js";
import { overlapCast } from "@opensesame/os-domain";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as push from "./push-enrolment.js";
import * as fixture from "./push-enrolment.test-support.js";

const { ENROL, worker, fetchFn, json } = fixture;
const { enablePush, disablePush, pushSeams } = push;
const noContent = () => new Response(null, { status: 204 });
const notFound = () => json({ error: "not_found" }, 404);
const failure = () => json({ error: "boom" }, 500);
const subscriptions =
  "https://id.example/v1/notification-channels/push/subscriptions/";

beforeEach(() => {
  fixture.installSeams();
  kvDelete(ledger.PUSH_PENDING_FORGET_KEY);
});
afterEach(fixture.restoreSeams);

describe("no call to the Identity API or the browser may hold the key for ever", () => {
  function stall({ signal }: RequestInit, error: Error) {
    return new Promise<never>((_, reject) => {
      signal?.addEventListener("abort", () => reject(error));
    });
  }

  it("gives up on a service that accepts the connection and says nothing", async () => {
    worker(null);
    pushSeams.requestTimeoutMs = 10;
    const error = new DOMException("aborted", "AbortError");
    fetchFn.mockImplementation((_url: string, init: RequestInit) =>
      stall(init, error),
    );
    await expect(enablePush(ENROL)).rejects.toMatchObject({
      code: "unavailable",
      message: expect.stringMatching(/not reachable/),
    });
    expect(fetchFn.mock.calls[0]?.[1]?.signal.aborted).toBe(true);
  });

  it("gives up on a body that never finishes arriving", async () => {
    worker(null);
    pushSeams.requestTimeoutMs = 10;
    fetchFn.mockImplementation(async (_url: string, init: RequestInit) => {
      const response = new Response("{}");
      response.json = () => stall(init, new Error("x"));
      return response;
    });
    await expect(enablePush(ENROL)).rejects.toMatchObject({
      code: "unsupported",
    });
  });

  it("gives up on a push service that never answers subscribe", async () => {
    pushSeams.subscribeWaitMs = 10;
    worker(
      null,
      vi.fn(() => new Promise(() => {})),
    );
    fetchFn.mockResolvedValueOnce(fixture.keyReply());
    await expect(enablePush(ENROL)).rejects.toMatchObject({
      code: "unavailable",
      message: expect.stringMatching(/push service could not be reached/),
    });
  });
});

describe("ids the Identity API may still list", () => {
  const pair = ["push_a", "push_b"];
  async function flush(ids: string[], live: string | null = null) {
    for (const id of ids) ledger.addPendingPushForget(id);
    await expect(
      push.flushPendingForgets(ENROL, live),
    ).resolves.toBeUndefined();
    return ledger.pendingPushForgets();
  }
  it("are forgotten one by one and cleared as each is", async () => {
    fetchFn.mockResolvedValue(noContent());
    expect(await flush(pair)).toEqual([]);
    expect(
      fetchFn.mock.calls.map(([url]) => String(url).split("/").pop()),
    ).toEqual(pair);
  });
  it("stay, with the rest, when the service cannot be reached, and nothing throws", async () => {
    fetchFn.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await expect(flush(pair)).resolves.toEqual(pair);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });
  it("stay when the service refuses", async () => {
    fetchFn.mockResolvedValueOnce(failure());
    expect(await flush(["push_a"])).toEqual(["push_a"]);
  });
  it("never include the id this browser is using again", async () => {
    expect(await flush(["push_live"], "push_live")).toEqual([]);
    expect(fetchFn).not.toHaveBeenCalled();
  });
  it("refuse anything that is not an opaque id", () => {
    for (const id of ["../../x", "a b", ""]) ledger.addPendingPushForget(id);
    expect(ledger.pendingPushForgets()).toEqual([]);
  });
});

describe("withdrawal", () => {
  const id = { subscriptionId: "push_1" };
  const full = { ...ENROL, ...id };
  function subscribed() {
    const held = fixture.subscription();
    worker(held);
    return held.unsubscribe;
  }
  it("withdraws by opaque id, never by the capability endpoint", async () => {
    const unsubscribe = subscribed();
    fetchFn.mockResolvedValueOnce(noContent());
    expect(await disablePush(full)).toEqual({ browser: true, server: true });
    const [url, init] = fetchFn.mock.calls[0] ?? [];
    expect(String(url)).toBe(`${subscriptions}push_1`);
    expect(init?.method).toBe("DELETE");
    expect(String(url)).not.toContain("push.example");
    expect(String(init?.body ?? "")).not.toContain("push.example");
    expect(unsubscribe).toHaveBeenCalledOnce();
  });
  it("treats an already-forgotten subscription as the outcome it wanted", async () => {
    const unsubscribe = subscribed();
    fetchFn.mockResolvedValueOnce(notFound());
    const gone = { ...ENROL, subscriptionId: "push_gone" };
    expect(await disablePush(gone)).toEqual({ browser: true, server: true });
    expect(unsubscribe).toHaveBeenCalledOnce();
  });
  it("stops delivering locally even when the server call fails", async () => {
    const unsubscribe = subscribed();
    fetchFn.mockResolvedValueOnce(failure());
    await expect(disablePush(full)).rejects.toBeInstanceOf(push.PushError);
    expect(unsubscribe).toHaveBeenCalledOnce();
  });
  it.each([
    ["undoes the browser half even with no id to name on the server", ENROL],
    [
      "undoes the browser half with no session to tell the server with, and says the server was not told",
      id,
    ],
  ] as const)("%s", async (_name, input) => {
    const unsubscribe = subscribed();
    expect(await disablePush(input)).toEqual({ browser: true, server: false });
    expect(fetchFn).not.toHaveBeenCalled();
    expect(unsubscribe).toHaveBeenCalledOnce();
  });
  it("is a no-op when nothing was subscribed here and nothing is on the server", async () => {
    worker(null);
    expect(await disablePush(ENROL)).toEqual({ browser: false, server: false });
  });
  async function expectServerOnly() {
    fetchFn.mockResolvedValueOnce(noContent());
    expect(await disablePush(full)).toEqual({ browser: false, server: true });
    expect(String(fetchFn.mock.calls[0]?.[0])).toBe(`${subscriptions}push_1`);
  }
  it("still tells the server when the browser has already lost the subscription", async () => {
    worker(null);
    await expectServerOnly();
  });
  it("does not hang on a worker that is not registered, and still tells the server", async () => {
    pushSeams.serviceWorkerContainer = () =>
      overlapCast({ ready: new Promise(() => {}) });
    await expectServerOnly();
  });
  it("lets the server forget one id on its own", async () => {
    fetchFn.mockResolvedValueOnce(notFound());
    const forget = push.forgetPushSubscription(ENROL, "push/odd id");
    await expect(forget).resolves.toBeUndefined();
    expect(String(fetchFn.mock.calls[0]?.[0])).toBe(
      `${subscriptions}push%2Fodd%20id`,
    );
  });
});
