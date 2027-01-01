/**
 * A network policy that changes under a running session reaches its carriers
 * (ADR 0150 §7). A socket stays open until someone closes it, so the session
 * holds each carrier to the plan again on every re-plan: one the new policy
 * does not allow is closed and shown as blocked, while the session, whose
 * capability is still approved, goes on, and so does a carrier the policy
 * still allows.
 */

import type { EffectivePlan } from "@opensesame/capability-composition";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { deferred } from "../__tests__/deferred.js";
import { FakeNet } from "./live-fakes.js";
import { plan } from "./live-plan.fixture.js";
import type { Carrier, CarrierFactory } from "./rendezvous.js";
import {
  currentHost,
  currentHostCarriers,
  endHosting,
  leaveLive,
  liveSeams,
  startHosting,
} from "./session.js";
import { type CarrierSpec, DIRECT_TRANSPORT } from "./transport.js";

const RELAY = "wss://relay.example.com";
const NTFY = "https://ntfy.example.com";

const allow = (...origins: string[]): EffectivePlan["network"] => ({
  externalServices: "allow",
  allowedServiceOrigins: origins,
});
const deny: EffectivePlan["network"] = {
  externalServices: "deny",
  allowedServiceOrigins: [],
};

const originalSeams = { ...liveSeams };
let current: EffectivePlan | null = null;
const listeners = new Set<() => void>();
let net: FakeNet;
let opened: string[] = [];
let closed: string[] = [];

function publish(next: EffectivePlan): void {
  current = next;
  for (const listener of [...listeners]) listener();
}

const nostr: CarrierSpec = { kind: "nostr", url: RELAY };
const broadcast: CarrierSpec = { kind: "broadcast", url: "" };

function carrier(spec: CarrierSpec, ready: () => void): Carrier {
  const name = spec.kind === "broadcast" ? "broadcast" : spec.url;
  opened.push(name);
  return {
    post: async () => {},
    listen: () => {
      ready();
      return () => {};
    },
    close: () => {
      closed.push(name);
    },
  };
}

async function host(specs: CarrierSpec[] = [nostr], factory?: CarrierFactory) {
  const ready = deferred();
  let pending = specs.length;
  const hosted = await startHosting({
    title: "Team",
    scope: { kind: "vault" },
    policy: "read",
    admission: "invite",
    minutes: 5,
    transport: net.transports(),
    routes: { ...DIRECT_TRANSPORT, carriers: specs },
    carriers:
      factory ??
      (async (spec) =>
        carrier(spec, () => {
          if (--pending === 0) ready.resolve();
        })),
  });
  if (!factory && currentHost() === hosted) await ready.promise;
  return hosted;
}

const statuses = () =>
  currentHostCarriers()?.states.map((state) => state.status) ?? [];

beforeEach(() => {
  net = new FakeNet();
  opened = [];
  closed = [];
  current = plan(true, false, allow());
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

describe("a policy that changes under a running session", () => {
  it("closes a socket carrier when external services are denied, and the session goes on", async () => {
    const hosted = await host();
    expect(opened).toEqual([RELAY]);
    expect(statuses()).toEqual(["ready"]);
    publish(plan(true, false, deny));
    expect(closed).toEqual([RELAY]);
    expect(statuses()).toEqual(["blocked"]);
    expect(currentHost()).toBe(hosted);
    expect(hosted.state.status).toBe("live");
  });

  it("closes it when its origin leaves the operator's list", async () => {
    await host([{ kind: "mqtt", url: RELAY }]);
    publish(plan(true, false, allow(RELAY)));
    expect(closed).toEqual([]);
    publish(plan(true, false, allow("wss://other.example.com")));
    expect(closed).toEqual([RELAY]);
    expect(statuses()).toEqual(["blocked"]);
  });

  it("closes only the carriers the policy no longer allows", async () => {
    await host([
      nostr,
      { kind: "nats", url: "wss://nats.example.com" },
      broadcast,
    ]);
    publish(plan(true, false, allow(RELAY)));
    expect(closed).toEqual(["wss://nats.example.com"]);
    expect(statuses()).toEqual(["ready", "blocked", "ready"]);
  });

  it("closes an ntfy stream the policy no longer allows, and leaves BroadcastChannel", async () => {
    await host([{ kind: "ntfy", url: NTFY }, broadcast]);
    publish(plan(true, false, deny));
    expect(closed).toEqual([NTFY]);
    expect(statuses()).toEqual(["blocked", "ready"]);
  });

  it("does not reopen a closed carrier when the policy allows it again", async () => {
    await host();
    publish(plan(true, false, deny));
    publish(plan(true, false, allow()));
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(opened).toEqual([RELAY]);
    expect(statuses()).toEqual(["blocked"]);
  });

  for (const [name, fails] of [
    [
      "does not turn a refused carrier's later failure into a connection fault",
      true,
    ],
    ["closes one that arrives after the policy withdrew it", false],
  ] as const) {
    it(name, async () => {
      const started = deferred();
      const release = deferred();
      const pending = release.promise.then(() => {
        if (fails) throw new Error("socket closed");
        return carrier(nostr, () => {});
      });
      await host([nostr], () => {
        started.resolve();
        return pending;
      });
      await started.promise;
      expect(statuses()).toEqual(["connecting"]);
      publish(plan(true, false, deny));
      expect(statuses()).toEqual(["blocked"]);
      release.resolve();
      if (fails) await expect(pending).rejects.toThrow("socket closed");
      else await pending;
      expect(closed).toEqual(fails ? [] : [RELAY]);
      expect(statuses()).toEqual(["blocked"]);
    });
  }
});
