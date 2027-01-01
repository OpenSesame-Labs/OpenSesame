/** @vitest-environment jsdom */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { configureHost } from "../host.js";
import { createMemoryStorage } from "../memory-storage.js";
import { createTestHost } from "../test-host.js";
import { deviceIdentitySeams } from "./device-identity.js";
import { identitySeams } from "./identity.js";
import {
  beginMagicLink,
  completeMagicLink,
  completeMagicLinkIfPresent,
} from "./magic-link-client.js";

const base = "https://identity.example.test";
const current = () => undefined;
const member = { principalId: "prn_member", accessToken: "pst_member" };

beforeEach(() => {
  configureHost(
    createTestHost({ storage: { session: createMemoryStorage() } }),
  );
  vi.spyOn(deviceIdentitySeams, "remoteIdentityApi").mockReturnValue(base);
  vi.spyOn(identitySeams, "restoreSession").mockImplementation(current);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function send(name = "ada", begin = beginMagicLink) {
  const handoff = await begin(`${name}@example.test`);
  handoff.commit();
  return JSON.parse(String(handoff.request.body));
}

function exchange(session = member, onExchange: () => void = current) {
  const fetchMock = vi.fn(
    async (_url: RequestInfo | URL, _init?: RequestInit) => {
      onExchange();
      return Response.json(session);
    },
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

it("keeps the verifier tab-local and adopts only a matching callback", async () => {
  const sent = await send();
  expect(sent.codeChallenge).not.toBe(sent.state);
  const session = { principalId: "prn_person", accessToken: "pst_secret" };
  const fetchMock = exchange(session);
  const code = "code-once";
  const reject = (state: string) =>
    expect(completeMagicLink(code, state, current)).rejects.toThrow(
      /did not match/u,
    );
  await reject(`${sent.state}wrong`);
  expect(fetchMock).not.toHaveBeenCalled();

  const { state, codeChallenge } = await send();
  const scrub = vi.fn();
  const query = `?magic_code=${code}&magic_state=${state}`;
  await expect(completeMagicLinkIfPresent(query, scrub, current)).resolves.toBe(
    true,
  );
  expect(scrub).toHaveBeenCalledOnce();
  const body = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body));
  expect(body).toMatchObject({ code, state });
  expect(body.codeVerifier).not.toBe(codeChallenge);
  expect(identitySeams.restoreSession).toHaveBeenCalledWith(
    expect.objectContaining({ ...session, issuerOrigin: base }),
    expect.any(Number),
    base,
  );
  await reject(state);
});

it("preserves a sent transaction when a later send is not committed", async () => {
  const { state } = await send("first");
  await beginMagicLink("failed-resend@example.test");
  exchange({ principalId: "prn_first", accessToken: "pst_first" });
  await expect(completeMagicLink("first-code", state, current)).resolves.toBe(
    true,
  );
});

it("refuses adoption when the captured ownership fence changes during exchange", async () => {
  const { state } = await send("race");
  let changed = false;
  exchange({ principalId: "prn_race", accessToken: "pst_race" }, () => {
    changed = true;
  });
  const assertCurrent = () => {
    if (changed) throw new Error("session generation changed");
  };
  await expect(
    completeMagicLink("race-code", state, assertCurrent),
  ).rejects.toThrow(/generation changed/u);
  expect(identitySeams.restoreSession).not.toHaveBeenCalled();
});

/** A fresh page resets the epoch and uses the real session adoption path. */
async function load() {
  vi.resetModules();
  const { deviceIdentitySeams } = await import("./device-identity.js");
  deviceIdentitySeams.remoteIdentityApi = () => base;
  const identity = await import("./identity.js");
  const proof = await import("./identity-token-proof.js");
  const magic = await import("./magic-link-client.js");
  return { identity, proof, magic };
}

async function requestLink(reload = true) {
  const page = await load();
  page.identity.clearSession();
  page.identity.clearSession();
  expect(page.identity.identitySessionEpoch()).toBe(2);
  const { state } = await send("ada", page.magic.beginMagicLink);
  const { identity, proof, magic } = reload ? await load() : page;
  const finish = () => magic.completeMagicLink("code", state, current);
  return { identity, proof, finish };
}

it("adopts a valid email-link return after the link reloads the app", async () => {
  const { identity, proof, finish } = await requestLink();
  expect(identity.identitySessionEpoch()).toBe(0);
  exchange();
  await expect(finish()).resolves.toBe(true);
  expect(identity.currentSession()).toMatchObject(member);
  expect(proof.hasPendingBearerRevokes(base)).toBe(false);
});

it.each([
  [
    "still refuses a reloaded return when a sign-out lands during the exchange",
    true,
  ],
  [
    "still refuses a same-load return after a sign-out since the request",
    false,
  ],
] as const)("%s", async (_, reload) => {
  const { identity, finish } = await requestLink(reload);
  if (reload) exchange(member, () => identity.clearSession());
  else {
    identity.clearSession();
    exchange();
  }
  await expect(finish()).rejects.toThrow(/ended while finishing sign-in/u);
  expect(identity.currentSession()).toBeNull();
});
