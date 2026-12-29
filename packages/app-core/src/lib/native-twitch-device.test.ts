import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { configureHost } from "../host.js";
import { createTestHost } from "../test-host.js";
import { forgetAtRestKeyForTest } from "./at-rest/key.js";
import {
  readDeviceRows,
  subscribeDeviceRows,
} from "./device-connector-records.js";
import * as kv from "./kv.js";
import { removeNativeConnectorWithCleanup } from "./native-connector-lifecycle.js";
import {
  access,
  challenge,
  clientId,
  device,
  deviceCode,
  disposers,
  form,
  interruptReply,
  refresh,
  token,
} from "./native-twitch-device.test-support.js";

beforeEach(kv.kvForgetAll);
afterEach(() => {
  for (const dispose of disposers.splice(0).reverse()) dispose();
  vi.restoreAllMocks();
  configureHost(createTestHost());
  forgetAtRestKeyForTest();
});

const bad = (data: { message: string; status?: number } | { error: string }) =>
  Response.json(data, { status: 400 });
const pending = () => bad({ message: "authorization_pending" });

it("authenticates a public Twitch client, proves its Helix user, restores sealed access, and revokes only the documented access token", async () => {
  const flow = await device();
  await flow.authorize(async (delay, signal) => {
    expect(flow.view()?.status).toBe("authorizing");
    expect(flow.state()?.pending.user?.verifier).toContain(deviceCode);
    expect(JSON.stringify(readDeviceRows())).not.toContain(deviceCode);
    await flow.wait(delay, signal);
  });
  expect(flow.view()).toMatchObject({
    status: "connected",
    identity: { id: "12345" },
  });
  const [issue, poll] = flow.fetcher.mock.calls.map(form);
  expect(issue.get("client_id")).toBe(clientId);
  expect(issue.has("client_secret")).toBe(false);
  expect(poll.get("grant_type")).toBe(
    "urn:ietf:params:oauth:grant-type:device_code",
  );
  expect(poll.get("device_code")).toBe(deviceCode);
  expect(poll.has("client_secret")).toBe(false);
  expect(flow.consent.mock.calls[0]?.[0]).toMatchObject({
    verificationUri: challenge.verification_uri,
    userCode: "ABCDEFGH",
  });
  const helix = flow.fetcher.mock.calls.find(([url]) =>
    String(url).includes("/helix/users"),
  );
  const headers = new Headers(helix?.[1]?.headers);
  expect(headers.get("Client-Id")).toBe(clientId);
  expect(headers.get("authorization")).toBe(`Bearer ${access}`);
  expect(JSON.stringify(flow.view())).not.toContain(access);
  expect(JSON.stringify(readDeviceRows())).not.toContain(refresh);
  flow.reload();
  expect(flow.view()?.status).toBe("connected");
  expect(await removeNativeConnectorWithCleanup(flow.id)).toBe(true);
  expect(flow.revokes()).toHaveLength(1);
  expect(form(flow.revokes()[0]).get("token")).toBe(access);
  expect(flow.view()).toBeNull();
});

it("honors authorization_pending and increases every subsequent polling interval after slow_down", async () => {
  const flow = await device(
    Response.json(challenge),
    bad({ status: 400, message: "authorization_pending" }),
    bad({ error: "slow_down" }),
    Response.json(token),
  );
  await flow.authorize();
  expect(flow.waits).toEqual([5000, 5000, 10000]);
  expect(flow.view()?.status).toBe("connected");
});

it("expires a finite device request without continuing to poll or reporting connected", async () => {
  const flow = await device(
    Response.json({ ...challenge, expires_in: 8 }),
    pending(),
  );
  await expect(flow.authorize()).rejects.toThrow("expired");
  expect(flow.waits).toEqual([5000, 3000]);
  expect(flow.fetcher).toHaveBeenCalledTimes(2);
  expect(flow.view()?.status).toBe("configuration");
  expect(flow.state()?.pending).toEqual({});
});

it("cancels before minting without leaving a blocked device request", async () => {
  const flow = await device();
  await expect(
    flow.authorize(async () => flow.controller.abort()),
  ).rejects.toThrow("declined");
  expect(flow.fetcher).toHaveBeenCalledTimes(1);
  expect(flow.state()?.pending).toEqual({});
  expect(flow.state()?.recovery).toEqual([]);
});

it("retains and revokes the minted access token when the user cancels during its reply", async () => {
  const flow = await interruptReply((x) => x.controller.abort(), "expired");
  expect(flow.revokes()).toHaveLength(1);
  expect(flow.state()?.grants).toEqual({});
  expect(flow.state()?.pending).toEqual({});
  expect(flow.view()?.status).toBe("configuration");
});

it("keeps an issued token durably recoverable after capability disposal during the mint reply", async () => {
  const flow = await interruptReply((x) => x.dispose(), "disposed");
  expect(flow.state()?.recovery[0]?.grant?.accessToken).toBe(access);
  expect(flow.view()?.status).toBe("cleanup");
  expect(JSON.stringify(readDeviceRows())).not.toContain(access);
});

it("records a lost token reply honestly and permits a fresh request", async () => {
  const flow = await device(Response.json(challenge));
  flow.fetcher.mockRejectedValueOnce(new Error("Lost token response"));
  await expect(flow.authorize()).rejects.toThrow("reached");
  const outcome = () =>
    flow.view()?.configuration.parameters.authorization_outcome;
  expect(outcome()).toBe("exchange-unobserved");
  expect(flow.view()?.status).toBe("configuration");
  expect(flow.revokes()).toHaveLength(0);
  await flow.authorize();
  expect(flow.view()?.status).toBe("connected");
  expect(outcome()).toBeUndefined();
});

it("does not revoke the active connection when device reauthorization reuses its access credential", async () => {
  const flow = await device();
  await flow.authorize();
  const previousRevision = flow.view()?.revision;
  await flow.authorize();
  expect(flow.view()?.status).toBe("connected");
  expect(flow.view()?.revision).toBeGreaterThan(previousRevision ?? 0);
  expect(flow.revokes()).toHaveLength(0);
});

it("commits verified authority and device-code consumption together before a later storage failure", async () => {
  const flow = await device();
  const release = subscribeDeviceRows(() => {
    if (flow.view()?.status === "connected")
      vi.mocked(kv.kvSeams.kvSetDurable).mockRejectedValueOnce(
        new Error("Device storage became full after activation"),
      );
  });
  try {
    await flow.authorize();
  } finally {
    release();
  }
  flow.reload();
  expect(flow.view()?.status).toBe("connected");
  expect(flow.state()?.pending).toEqual({});
});
