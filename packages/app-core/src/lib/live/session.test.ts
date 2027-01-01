/**
 * Live sessions live in `session.ts`, not in the capability module, so a
 * re-plan cannot drop a joiner — and so the module's disposal cannot end a
 * session either. What does end one, hosted or joined, is the plan ceasing
 * to approve `sharing.live` (ADR 0150 §7): the operator prohibits it, or the
 * person switches it off. Both directions are pinned here, against plans the
 * real resolver made.
 */

import type { EffectivePlan } from "@opensesame/capability-composition";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { deferred } from "../__tests__/deferred.js";
import { FakeNet } from "./live-fakes.js";
import { plan } from "./live-plan.fixture.js";
import type { TransportFactory } from "./p2p.js";
import type { Carrier, CarrierFactory } from "./rendezvous.js";
import {
  currentGuest,
  currentHost,
  endHosting,
  joinLive,
  leaveLive,
  liveSeams,
  planApprovesLive,
  startHosting,
} from "./session.js";
import { type CarrierSpec, DIRECT_TRANSPORT } from "./transport.js";

const originalSeams = { ...liveSeams };
let current: EffectivePlan | null = null;
const listeners = new Set<() => void>();
let net: FakeNet;
let opened: string[] = [];
let closed: string[] = [];

/** The composition store publishing `next` to whoever listens. */
function publish(next: EffectivePlan | null): void {
  current = next;
  for (const listener of [...listeners]) listener();
}

const broadcast: CarrierSpec = { kind: "broadcast", url: "" };

function carrier(spec: CarrierSpec, ready: () => void): Carrier {
  const name = spec.kind === "broadcast" ? "broadcast" : spec.url;
  opened.push(name);
  let listening = false;
  return {
    post: async () => {},
    listen: () => {
      listening = true;
      ready();
      return () => {};
    },
    close: () => {
      closed.push(name);
      if (!listening) ready();
    },
  };
}

// Signal readiness from the carrier lifecycle, including a revoked late arrival.
function tracked(count = 1) {
  const done = deferred();
  const open: CarrierFactory = async (spec) =>
    carrier(spec, () => {
      if (--count === 0) done.resolve();
    });
  return { open, ready: done.promise };
}

async function host(
  specs: CarrierSpec[] = [broadcast],
  factory?: CarrierFactory,
) {
  const { ready, open } = tracked(specs.length);
  const hosted = await startHosting({
    title: "Team",
    scope: { kind: "vault" },
    policy: "read",
    admission: "invite",
    minutes: 5,
    transport: net.transports(),
    routes: { ...DIRECT_TRANSPORT, carriers: specs },
    carriers: factory ?? open,
  });
  if (!factory && currentHost() === hosted) await ready;
  return hosted;
}

const input = (link: Parameters<typeof joinLive>[0]["link"]) => ({
  link,
  code: null,
  name: "Ada",
  note: "",
  transport: net.transports(),
  useRoutes: false,
  unverifiedManual: true,
});

async function join(existing?: Awaited<ReturnType<typeof host>>) {
  const hosted = existing ?? (await host());
  const { open, ready } = tracked();
  const guest = await joinLive({
    ...input(hosted.link),
    useRoutes: true,
    carriers: open,
  });
  await ready;
  return { hosted, guest };
}

beforeEach(() => {
  net = new FakeNet();
  opened = [];
  closed = [];
  current = plan(true);
  listeners.clear();
  Object.assign(liveSeams, {
    items: () => [],
    onLock: () => () => {},
    plan: () => current,
    onPlan: (handler: () => void) => {
      listeners.add(handler);
      return () => listeners.delete(handler);
    },
  });
});

afterEach(() => {
  leaveLive();
  endHosting();
  Object.assign(liveSeams, originalSeams);
});

describe("planApprovesLive", () => {
  it("reads the resolver's own verdict", () => {
    expect(planApprovesLive(plan(true))).toBe(true);
    expect(planApprovesLive(plan(false))).toBe(false);
    expect(planApprovesLive(plan(true, true))).toBe(false);
  });
});

describe("withdrawing Live sessions ends what is running", () => {
  it("ends a hosted session, its carriers and its peer, when the person switches it off", async () => {
    const hosted = await host();
    expect(opened).toHaveLength(1);
    expect(currentHost()).toBe(hosted);
    expect(listeners.size).toBe(1);
    publish(plan(false));
    expect(currentHost()).toBeNull();
    expect(hosted.state.status).toBe("ended");
    expect(closed).toEqual(opened);
    expect(listeners.size).toBe(0);
  });

  it("ends a joined session and its carriers when the operator prohibits it", async () => {
    const { hosted, guest } = await join();
    expect(currentGuest()).toBe(guest);
    expect(opened).toHaveLength(2);
    publish(plan(true, true));
    expect(currentGuest()).toBeNull();
    expect(currentHost()).toBeNull();
    expect(hosted.state.status).toBe("ended");
    expect(closed).toHaveLength(2);
    expect(listeners.size).toBe(0);
  });

  it("does nothing on a plan that is not resolved yet", async () => {
    await join();
    publish(null);
    expect(currentHost()).not.toBeNull();
    expect(currentGuest()).not.toBeNull();
  });
});

describe("a session started after the plan withdrew Live sessions", () => {
  it("never stands: a host comes back ended and is not the current one", async () => {
    current = plan(false);
    const hosted = await host();
    expect(hosted.state.status).toBe("ended");
    expect(currentHost()).toBeNull();
    expect(opened).toHaveLength(0);
    expect(listeners.size).toBe(0);
  });

  it("never stands: a joiner is left before it asks", async () => {
    const hosted = await host();
    current = plan(false);
    const { guest } = await join(hosted);
    expect(currentGuest()).toBeNull();
    expect(currentHost()).toBeNull();
    expect(guest.status.at).not.toBe("request");
    expect(listeners.size).toBe(0);
  });
});

describe("a re-plan that still approves it drops nobody", () => {
  it("keeps both sessions through a lock, an unlock and a consent commit", async () => {
    const { hosted, guest } = await join();
    publish(plan(true));
    publish(null);
    publish(plan(true));
    publish(plan(true));
    expect(currentHost()).toBe(hosted);
    expect(currentGuest()).toBe(guest);
    expect(hosted.state.status).toBe("live");
    expect(closed).toHaveLength(0);
    expect(listeners.size).toBe(1);
  });

  it("stops watching once nothing is running", async () => {
    const { hosted } = await join();
    leaveLive();
    expect(listeners.size).toBe(1);
    endHosting();
    expect(listeners.size).toBe(0);
    expect(hosted.state.status).toBe("ended");
  });
});

describe("a join that outlives whoever asked", () => {
  it("is refused before it starts once it is withdrawn", async () => {
    const hosted = await host();
    await expect(
      joinLive({ ...input(hosted.link), stillWanted: () => false }),
    ).rejects.toThrow("join_withdrawn");
    expect(currentGuest()).toBeNull();
  });

  it("does not end the session that replaced it when its own dial fails", async () => {
    const hosted = await host();
    const dialing = deferred();
    const release = deferred();
    const transport: TransportFactory = (routing) => ({
      ...net.transports()(routing),
      dial: async () => {
        dialing.resolve();
        await release.promise;
        throw new Error("no dial");
      },
    });
    const first = joinLive({ ...input(hosted.link), transport });
    await dialing.promise;
    const second = await joinLive(input(hosted.link));
    release.resolve();
    await expect(first).rejects.toThrow("no dial");
    expect(currentGuest()).toBe(second);
  });
});
