import type { BoundaryValue } from "@opensesame/os-domain";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  createLocalAgentKey,
  verifyLocalAgentChallenge,
} from "./local-agent.js";
import {
  type LocalBrowserProfile,
  signInLocalBrowser,
} from "./local-browser.js";
import { parseLocalAuthorizationRequest } from "./local-protocol.js";

const origin = "https://issuer.example.test";
const clientId = "local_00000000-0000-4000-8000-000000000001";
type Session = Awaited<ReturnType<typeof signInLocalBrowser>>;
type Outcome = { value: Session } | { error: Error };
let browser: EventTarget;
let transferred: MessagePort | undefined;
function createPopup() {
  let replace!: (url: string) => void;
  const navigation = new Promise<string>((resolve) => {
    replace = resolve;
  });
  return {
    closed: false,
    close() {
      this.closed = true;
    },
    navigation,
    location: { replace },
    postMessage:
      vi.fn<
        (message: BoundaryValue, origin: string, ports: MessagePort[]) => void
      >(),
  };
}
let popup: ReturnType<typeof createPopup>;
let target: string;
let session: Session | null;
beforeEach(() => {
  session = null;
  transferred = undefined;
  popup = createPopup();
  browser = Object.assign(new EventTarget(), { open: () => popup });
  vi.stubGlobal("window", browser);
  vi.stubGlobal("location", { origin: "https://rp.example.test" });
});
afterEach(() => {
  transferred?.close();
  if (vi.isFakeTimers()) vi.useRealTimers();
  session?.close();
  browser.dispatchEvent(new Event("pagehide"));
  vi.unstubAllGlobals();
});

async function open(agent?: LocalBrowserProfile["agent"]) {
  const profile: LocalBrowserProfile = {
    authorizationEndpoint: `${origin}/identity/authorize`,
    clientId,
    redirectUri: "https://rp.example.test/callback",
    scopes: ["openid"],
  };
  if (agent) profile.agent = agent;
  let settled: Outcome | null = null;
  const result = signInLocalBrowser(profile).then(
    (value): Outcome => ({ value }),
    (error: Error): Outcome => ({ error }),
  );
  void result.then((outcome) => {
    settled = outcome;
  });
  target = await popup.navigation;
  expect(target).not.toBe("");
  const request = parseLocalAuthorizationRequest(new URL(target).search);
  return { result, request, settled: () => settled };
}

async function readyChannel(
  agent?: LocalBrowserProfile["agent"],
  version?: string,
) {
  const opened = await open(agent);
  const { state } = opened.request;
  const readyData = { type: "opensesame:local:ready", state };
  const data = version === undefined ? readyData : { ...readyData, version };
  function ready(source: typeof popup, from = origin) {
    const event = new Event("message");
    browser.dispatchEvent(Object.assign(event, { source, origin: from, data }));
  }
  ready({ ...popup });
  ready(popup, "https://attacker.example.test");
  expect(popup.postMessage).not.toHaveBeenCalled();
  ready(popup);
  const call = popup.postMessage.mock.calls[0];
  const port = call?.[2][0];
  if (!port) throw new Error("Missing transferred port");
  transferred = port;
  const send = (type: string, data = {}) =>
    port.postMessage({ type, state, ...data });
  const code = () => send("code", { code: "c".repeat(43) });
  const receive = () =>
    new Promise<MessageEvent>((resolve) => {
      port.onmessage = resolve;
    });
  return { ...opened, port, send, code, receive, handshake: call[0] };
}

const failure = (message: string) => ({ error: { message } });

function stubAgent() {
  const keyId = "k".repeat(43);
  return { principalId: clientId, keyId, signChallenge: vi.fn() };
}

it("signs only the configured agent challenge before accepting an agent code", async () => {
  const key = await createLocalAgentKey();
  const principalId = "local_00000000-0000-4000-8000-000000000002";
  const sign = vi.fn((challenge) =>
    key.signChallenge(challenge, origin, principalId),
  );
  const { result, send, receive } = await readyChannel({
    principalId,
    keyId: key.keyId,
    signChallenge: sign,
  });
  const challenge = {
    nonce: "n".repeat(43),
    principalId,
    keyId: key.keyId,
    origin,
    expiresAt: Date.now() + 60_000,
  };
  const proof = receive();
  send("agent_challenge", {
    ...challenge,
    expiresAt: String(challenge.expiresAt),
  });
  const reply = (await proof).data;
  expect(reply.type).toBe("agent_proof");
  await verifyLocalAgentChallenge(reply.proof, challenge, key.publicKey);
  send("agent_verified", { id: reply.id });
  send("closed");
  expect(await result).toHaveProperty("error");
  expect(sign).toHaveBeenCalledOnce();
});

it.each(["principalId", "keyId", "origin", "expiresAt"])(
  "never signs a mismatched agent challenge %s",
  async (field) => {
    const agent = stubAgent();
    const { result, send } = await readyChannel(agent);
    send("agent_challenge", {
      nonce: "n".repeat(43),
      principalId: clientId,
      keyId: agent.keyId,
      origin,
      expiresAt: String(Date.now() + 60_000),
      [field]: "wrong",
    });
    expect(await result).toMatchObject(failure("agent_authentication_failed"));
    expect(agent.signChallenge).not.toHaveBeenCalled();
  },
);

async function connect(channel = readyChannel()) {
  const opened = await channel;
  const { request, code, receive } = opened;
  const exchange = receive();
  code();
  const message = await exchange;
  const now = Date.now();
  const identity = {
    type: "identity",
    state: request.state,
    id: message.data.id,
    issuer: origin,
    audience: clientId,
    sub: "00000000-0000-4000-8000-000000000002",
    nonce: request.nonce,
    scope: "openid",
    authTime: String(now),
    expiresAt: String(now + 60_000),
  };
  return { ...opened, identity };
}

async function signedIn(channel = readyChannel()) {
  const { result, port, identity } = await connect(channel);
  port.postMessage(identity);
  const outcome = await result;
  if (!("value" in outcome)) throw outcome.error;
  session = outcome.value;
  return { session, port, identity };
}

it("accepts the exact popup/channel only and exposes no code or verifier", async () => {
  const { session, identity } = await signedIn();
  expect(session.identity.subject).toBe(identity.sub);
  expect(Object.keys(session).sort()).toEqual([
    "check",
    "close",
    "identity",
    "revoke",
  ]);
  expect(target).not.toContain("code_verifier");
  expect(target).not.toContain("access_token");
});

it("rejects an authorization code before proving the requested agent", async () => {
  const agent = stubAgent();
  const { result, code } = await readyChannel(agent);
  code();
  expect(await result).toHaveProperty("error");
  expect(agent.signChallenge).not.toHaveBeenCalled();
  expect(popup.closed).toBe(true);
});
it.each([
  { issuer: "https://attacker.example.test" },
  { audience: "other" },
  { nonce: "wrong" },
  { expiresAt: "0" },
  { authTime: "Infinity" },
  { type: "unverified" },
  { scope: "admin" },
  { sub: "local_00000000-0000-4000-8000-000000000002" },
  { sub: "" },
  { sub: "00000000-0000-4000-0000-000000000002" },
  { sub: "00000000-0000-4000-8000-000000000002-suffix" },
])("refuses untrusted identity metadata %j", async (patch) => {
  const { result, port, identity } = await connect();
  port.postMessage({ ...identity, ...patch });
  const outcome = await result;
  expect(outcome).toHaveProperty("error");
  expect(outcome).toMatchObject(failure("invalid_identity"));
  expect(popup.closed).toBe(true);
});

it("reports a stable refusal code without reflecting issuer error bodies", async () => {
  const { result, send, identity } = await connect();
  send("error", {
    id: identity.id,
    error: "private provider response sentinel",
  });
  expect(await result).toMatchObject(failure("authorization_unavailable"));
  expect(popup.closed).toBe(true);
});

it("refuses a scope outside consent before sending any request", async () => {
  const { session, port } = await signedIn();
  const receive = vi.fn();
  port.onmessage = receive;
  await expect(session.check("records:write")).rejects.toThrow(
    "scope_not_granted",
  );
  expect(receive).not.toHaveBeenCalled();
  expect(popup.closed).toBe(false);
});

it.each(["popup_closed", "local_request_timeout"])(
  "fails closed with a stable %s reason",
  async (reason) => {
    vi.useFakeTimers();
    const { result } = await connect();
    if (reason === "popup_closed") popup.closed = true;
    await vi.advanceTimersByTimeAsync(
      reason === "local_request_timeout" ? 10_000 : 1000,
    );
    expect(await result).toMatchObject(failure(reason));
    expect(popup.closed).toBe(true);
  },
);

it("keeps consent usable after a wall-clock correction without extending its lifetime", async () => {
  vi.useFakeTimers();
  const { result } = await readyChannel();
  vi.setSystemTime(Date.now() - 3_600_000);
  await vi.advanceTimersByTimeAsync(1000);
  expect(popup.closed).toBe(false);
  await vi.advanceTimersByTimeAsync(300_000);
  expect(await result).toMatchObject(failure("authorization_expired"));
  expect(popup.closed).toBe(true);
});

it.each([-3_600_000, 3_600_000])(
  "does not extend an active session when the wall clock changes by %i ms",
  async (correction) => {
    vi.useFakeTimers();
    const { session } = await signedIn();
    vi.setSystemTime(Date.now() + correction);
    // The liveness timer observes expiry on its next one-second tick.
    await vi.advanceTimersByTimeAsync(correction < 0 ? 61_000 : 1000);
    expect(popup.closed).toBe(true);
    await expect(session.check()).rejects.toThrow("local_session_unavailable");
  },
);

// A popup can drop its port on navigation or remount. Check teardown before
// afterEach closes the session or restores real timers.
const realImmediate = globalThis.setImmediate;
function live(title: string, run: () => Promise<void>) {
  it(title, async () => {
    vi.useFakeTimers();
    const added = vi.spyOn(browser, "addEventListener");
    const removed = vi.spyOn(browser, "removeEventListener");
    await run();
    expect(vi.getTimerCount()).toBe(0);
    for (const event of ["message", "pagehide"]) {
      const listeners = added.mock.calls.filter(([type]) => type === event);
      const detached = removed.mock.calls.filter(([type]) => type === event);
      expect(listeners.length).toBeGreaterThan(0);
      expect(detached).toEqual(listeners);
    }
    expect(popup.closed).toBe(true);
  });
}

const versioned = () => readyChannel(undefined, "1");
async function acknowledged() {
  const channel = await versioned();
  channel.send("connected", { version: "1" });
  for (let turn = 0; turn < 2; turn++)
    await new Promise((resolve) => realImmediate(resolve));
  return channel;
}

for (const [when, start] of [
  ["before connect", open],
  ["after connect but before the result", acknowledged],
] as const) {
  live(`rejects promptly when the popup closes ${when}`, async () => {
    const { result, settled } = await start();
    popup.closed = true;
    await vi.advanceTimersByTimeAsync(1000);
    expect(settled()).toMatchObject(failure("popup_closed"));
    expect(await result).toMatchObject(failure("popup_closed"));
  });
}

live(
  "rejects at the handshake deadline, not at 300 s, when connect goes unanswered",
  async () => {
    const { result, handshake, settled } = await versioned();
    expect(handshake).toMatchObject({
      type: "opensesame:local:connect",
      version: "1",
    });
    await vi.advanceTimersByTimeAsync(9_999);
    expect(settled()).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(settled()).toMatchObject(failure("local_handshake_timeout"));
    await result;
  },
);

live("refuses a first message that is not the acknowledgement", async () => {
  const { result, code } = await versioned();
  code();
  expect(await result).toMatchObject(failure("invalid_response"));
});

live(
  "signs in after the acknowledgement and clears every timer on close",
  async () => {
    const { session } = await signedIn(acknowledged());
    await vi.advanceTimersByTimeAsync(10_000);
    expect(popup.closed).toBe(false);
    session.close();
  },
);

live("tolerates an issuer that announces no channel version", async () => {
  const channel = readyChannel();
  const { settled } = await channel;
  await vi.advanceTimersByTimeAsync(60_000);
  expect(settled()).toBeNull();
  const { session } = await signedIn(channel);
  session.close();
});

for (const [name, type, data, reason] of [
  ["an issuer error", "error", { error: "x" }, "authorization_unavailable"],
  ["an issuer close", "closed", {}, "local_session_closed"],
] as const) {
  live(`clears every timer after ${name}`, async () => {
    const { result, send } = await acknowledged();
    send(type, data);
    expect(await result).toMatchObject(failure(reason));
  });
}

live("clears every timer at the overall deadline", async () => {
  const { result } = await acknowledged();
  await vi.advanceTimersByTimeAsync(300_000);
  expect(await result).toMatchObject(failure("authorization_expired"));
});
