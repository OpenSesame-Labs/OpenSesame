import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  readDeviceRows,
  subscribeDeviceRows,
} from "./device-connector-records.js";
import * as kv from "./kv.js";
import {
  removeNativeConnectorWithCleanup,
  retryNativeConnectorCleanup,
} from "./native-connector-lifecycle.js";
import { retryRetainedNativeOAuthGrants } from "./native-oauth-session.js";
import {
  access,
  backend,
  challenge,
  clientId,
  device,
  deviceCode,
  form,
  interruptReply,
  refresh,
  restoreDevice,
  runtime,
  signedIn,
  token,
  validation,
} from "./native-twitch-device.test-support.js";
import {
  parseNativeTwitchDeviceToken as parseToken,
  requestNativeTwitchDevice,
} from "./native-twitch-device-http.js";

beforeEach(kv.kvForgetAll);
afterEach(restoreDevice);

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
    if (flow.view()?.status === "connected") failStorage();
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

function activation(verification_uri: string) {
  backend();
  const { fetcher, consent, transport } = runtime();
  fetcher.mockResolvedValueOnce(
    Response.json({ ...challenge, verification_uri }),
  );
  return {
    consent,
    request: requestNativeTwitchDevice(clientId, [], transport),
  };
}

it.each([
  "https://evil.example/activate?device-code=ABCDEFGH",
  "https://www.twitch.tv/activate?device-code=OTHER",
  "https://www.twitch.tv/activate?public=false",
  "https://www.twitch.tv/activate?device-code=ABCDEFGH&device-code=ABCDEFGH",
  "https://www.twitch.tv/activate?device_code=ABCDEFGH",
  "https://www.twitch.tv/activate#access_token=private",
])(
  "refuses an unsafe or undocumented verification URI %s before opening consent",
  async (verification_uri) => {
    const { request, consent } = activation(verification_uri);
    await expect(request).rejects.toThrow("valid");
    expect(consent).not.toHaveBeenCalled();
  },
);
it("uses Twitch's documented public-client prefill when the provider returns its bare activation page", async () => {
  const { request } = activation("https://www.twitch.tv/activate");
  expect((await request).verification_uri).toBe(challenge.verification_uri);
});

it("parses Twitch's array scopes and retains recognizable credentials when the protocol is invalid", () => {
  expect(parseToken(token)).toMatchObject({
    accessToken: access,
    protocolValid: true,
    scopes: [],
  });

  const invalid = { accessToken: access, protocolValid: false };
  expect(parseToken({ ...token, token_type: "mac" })).toMatchObject(invalid);
  expect(parseToken({ ...token, scope: "user:read:email" })).toMatchObject({
    ...invalid,
    scopes: null,
  });
  expect(
    parseToken({ ...token, refresh_token: { invalid: true } }),
  ).toMatchObject(invalid);
});

it.each([
  [
    "retains and compensates an issued access token even when its refresh field is malformed",
    () => Response.json({ ...token, refresh_token: { invalid: true } }),
    "valid",
  ],
  [
    "rejects fabricated scopes even if a recognizable access token was returned",
    () => Response.json({ ...token, scope: ["channel:manage:broadcast"] }),
    "permissions",
  ],
  [
    "compensates a token-bearing non-success response instead of dropping an issued credential",
    () => Response.json(token, { status: 400 }),
    "valid",
  ],
] as const)("%s", async (_, reply, reason) => {
  const flow = await device(Response.json(challenge), reply());
  await expect(flow.authorize()).rejects.toThrow(reason);
  expect(flow.revokes()).toHaveLength(1);
  expect(flow.state()?.grants).toEqual({});
  expect(flow.view()?.status).toBe("configuration");
});

async function mismatch(client_id: string, ...helix: Response[]) {
  const flow = await device(
    Response.json(challenge),
    Response.json(token),
    validation(client_id),
    ...helix,
  );
  await expect(flow.authorize()).rejects.toThrow("valid");
  expect(flow.view()?.status).toBe("configuration");
  return flow.fetcher.mock.calls;
}
it("rejects a token validated for a different public client before calling Helix", async () => {
  const calls = await mismatch("another-client");
  expect(calls.some(([url]) => String(url).includes("/helix/users"))).toBe(
    false,
  );
});

it("rejects a Helix user that does not match the token's validated user", async () => {
  await mismatch(
    clientId,
    Response.json({
      data: [{ id: "OTHER", login: "other", display_name: "Other" }],
    }),
  );
});

it("ends polling after provider rejection and clears the unused device code", async () => {
  const flow = await device(
    Response.json(challenge),
    bad({ error: "access_denied" }),
  );
  await expect(flow.authorize()).rejects.toThrow("declined");
  expect(flow.fetcher).toHaveBeenCalledTimes(2);
  expect(flow.state()?.pending).toEqual({});
});

it("keeps polling finite even if the wall clock moves backwards", async () => {
  const flow = await device(
    Response.json({ ...challenge, expires_in: 8 }),
    pending(),
    pending(),
  );
  const job = flow.authorize(async (delay) => {
    flow.advance(-60_000);
    expect(delay).toBeLessThanOrEqual(5000);
  });
  await expect(job).rejects.toThrow("expired");
  expect(flow.fetcher).toHaveBeenCalledTimes(3);
});

const rotated = {
  ...token,
  access_token: "test-rotated-access",
  refresh_token: "test-rotated-one-use-refresh",
};

it("seals a one-use refreshed pair before verification and revokes the still-valid old access token", async () => {
  const flow = await signedIn();
  flow.fetcher.mockImplementationOnce(async (...args) => {
    const request = form(args);
    expect(request.get("grant_type")).toBe("refresh_token");
    expect(request.get("refresh_token")).toBe(refresh);
    expect(request.get("client_id")).toBe(clientId);
    expect(request.has("client_secret")).toBe(false);
    expect(flow.retained()?.filter((value) => value === access)).toHaveLength(
      2,
    );
    return Response.json(rotated);
  });
  await flow.rotate();
  expect(flow.view()?.status).toBe("connected");
  expect(flow.state()?.grants.user).toMatchObject({
    accessToken: rotated.access_token,
    refreshToken: rotated.refresh_token,
  });
  expect(flow.revoked()).toEqual([access]);
});

it.each([
  [
    "preserves both known access tokens for actual revocation when disposal interrupts rotated token verification",
    false,
  ],
  [
    "preserves retryable rotated credentials if storage failure and disposal also prevent immediate compensation",
    true,
  ],
] as const)("%s", async (_, storageFailure) => {
  const flow = await signedIn();
  flow.fetcher.mockImplementationOnce(async () => {
    if (storageFailure) failStorage();
    flow.dispose();
    return Response.json(rotated);
  });
  await expect(flow.rotate()).rejects.toThrow("disposed");
  if (storageFailure) await retryRetainedNativeOAuthGrants(flow.id);
  expect(flow.retained()).toContain(access);
  expect(flow.retained()).toContain(rotated.access_token);
  expect(flow.view()?.status).toBe("cleanup");
});
it("does not claim a lost refresh reply was revoked and still revokes the old observed access token", async () => {
  const flow = await signedIn();
  flow.fetcher
    .mockClear()
    .mockRejectedValueOnce(new Error("Lost rotated pair response"));
  await expect(flow.rotate()).rejects.toThrow("reached");
  expect(flow.view()?.configuration.parameters.authorization_outcome).toBe(
    "refresh-unobserved",
  );
  expect(flow.state()?.grants).toEqual({});
  expect(flow.view()?.status).toBe("configuration");
  expect(flow.revoked()).toEqual([access]);
  expect(flow.fetcher).toHaveBeenCalledTimes(3);
});

it("retries a failed revoke once for the sole observed access token", async () => {
  const flow = await signedIn();
  flow.fetcher
    .mockRejectedValueOnce(new Error("lost"))
    .mockRejectedValueOnce(new Error("offline"));
  await expect(flow.rotate()).rejects.toThrow("reached");
  expect(flow.retained()).toEqual([access]);
  await retryNativeConnectorCleanup(flow.id);
  expect(flow.revoked()).toEqual([access, access]);
  expect(flow.retained()).toEqual([]);
});

it("does not revoke a provider's reused access credential after storing its new refresh token", async () => {
  const flow = await signedIn();
  flow.fetcher.mockResolvedValueOnce(
    Response.json({ ...rotated, access_token: access }),
  );
  await flow.rotate();
  expect(flow.view()?.status).toBe("connected");
  expect(flow.state()?.grants.user?.refreshToken).toBe(rotated.refresh_token);
  expect(flow.revoked()).toHaveLength(0);
});

function failStorage() {
  vi.mocked(kv.kvSeams.kvSetDurable).mockRejectedValueOnce(
    new Error("Device storage full"),
  );
}
it("immediately compensates both observed access tokens if sealing a one-use rotated pair fails", async () => {
  const flow = await signedIn();
  flow.fetcher.mockImplementationOnce(async () => {
    failStorage();
    return Response.json(rotated);
  });
  await expect(flow.rotate()).rejects.toThrow("could not be sealed");
  expect(flow.revoked()).toContain(rotated.access_token);
  expect(flow.revoked()).toHaveLength(2);
  expect(flow.revoked()).toContain(access);
  expect(flow.state()?.grants).toEqual({});
  expect(flow.state()?.recovery).toEqual([]);
  expect(flow.view()?.status).toBe("configuration");
});
