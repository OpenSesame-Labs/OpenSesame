import { describe, expect, it, vi } from "vitest";
/**
 * A device joins a hosted session over the owner's NATS relay, asks for
 * authority, and uses the connections the owner picked (ADR 0196) — the
 * whole road, through the real pairing, the real sealed seat channel and the
 * real broker, with only the network faked.
 */
import { approveAs } from "./device-approval.test-support.js";
import { DeviceError } from "./device-client.js";
import { DeviceJoinError, joinAsDevice } from "./device-session.js";
import {
  VAULT_SECRET,
  bindPort,
  github,
  host,
  joinDevice,
  pendingRequest,
  profile,
  useDeviceSession,
} from "./device-session.test-support.js";
import { settle } from "./live-clock.fixture.js";
import { FakeBus, FakeNet } from "./live-fakes.js";
import type { Carrier, CarrierFactory } from "./rendezvous.js";
import { endHosting, joinLive, startHosting } from "./session.js";

useDeviceSession();

async function inviteRoom() {
  bindPort();
  const bus = new FakeBus();
  const owner = await host(bus, { admission: "invite" });
  return { bus, owner };
}

async function approvedDevice() {
  bindPort();
  const bus = new FakeBus();
  const owner = await host(bus);
  const session = await joinDevice(owner, bus);
  const authorized = session.client.authorize();
  const pending = await pendingRequest(owner);
  await approveAs(owner.devices, pending.id, {
    connections: ["c-github"],
    minutes: 5,
  });
  await authorized;
  return { owner, session };
}

describe("a device in an open session", () => {
  it("asks, is allowed by the owner, lists and calls — and the relay sees none of it", async () => {
    bindPort();
    const bus = new FakeBus();
    const owner = await host(bus);
    const session = await joinDevice(owner, bus);
    expect(owner.state.guests[0]).toMatchObject({
      kind: "device",
      name: "work laptop",
      state: "joined",
    });

    let shown = "";
    const authorized = session.client.authorize({
      want: ["c-github"],
      onCode: (view) => {
        shown = view.userCode;
      },
    });
    // A failed assertion below must not leave this rejecting unobserved.
    authorized.catch(() => undefined);
    const pending = await pendingRequest(owner);
    // The owner's tab knows the request a moment before the device has
    // received its code, so wait for the device to have shown it.
    for (let round = 0; round < 60 && shown === ""; round += 1) await settle(5);
    // The owner compares the code on their screen with the device's.
    expect(pending.userCode).toBe(shown);
    expect(pending.want).toEqual(["c-github"]);
    expect(
      await approveAs(owner.devices, pending.id, {
        connections: ["c-github"],
        minutes: 15,
      }),
    ).toBe("approved");
    const granted = await authorized;
    expect(granted.connections.map((entry) => entry.id)).toEqual(["c-github"]);

    expect(
      (await session.client.connections()).map((entry) => entry.id),
    ).toEqual(["c-github"]);
    const result = await session.client.call(
      "c-github",
      "provider.repositories.read",
      {},
    );
    expect(result.items).toEqual([
      { id: "acme/api", label: "acme/api", url: "https://x.test/acme/api" },
    ]);
    await expect(
      session.client.call("c-linear", "provider.read"),
    ).rejects.toMatchObject({ code: "access_denied" });

    // What the owner's screen can show of it, and nothing more.
    expect(owner.state.log.map((entry) => entry.what)).toEqual([
      "invoke",
      "denied",
    ]);
    // A relay that carries every frame sees none of the words.
    const seen = bus.seen.map(({ frame }) => frame).join("\n");
    for (const word of [
      "acme/api",
      "GitHub",
      "provider.repositories.read",
      shown,
      "work laptop",
      VAULT_SECRET,
    ])
      expect(seen).not.toContain(word);
    await session.leave();
  });

  it("shows a device nothing of the owner's vault, and gives it no value", async () => {
    bindPort();
    const bus = new FakeBus();
    const owner = await startHosting({
      title: "Team",
      scope: { kind: "vault" },
      policy: "edit",
      admission: "open",
      minutes: 30,
      transport: new FakeNet().transports(),
      routes: profile(),
      carriers: bus.factory(),
      devices: true,
    });
    await settle();
    const session = await joinDevice(owner, bus);
    const status = session.guest.status;
    expect(status.at === "joined" ? status.catalog.items : null).toEqual([]);
    expect(
      await session.guest.request("reveal", github.id, "password"),
    ).toBeNull();
    expect(await session.guest.edit(github.id, "password", "x")).toBeNull();
    await session.leave();
  });

  it("is told no, and the owner's refusal ends the wait", async () => {
    bindPort();
    const bus = new FakeBus();
    const owner = await host(bus);
    const session = await joinDevice(owner, bus);
    const authorized = session.client.authorize();
    const pending = await pendingRequest(owner);
    owner.devices?.deny(pending.id);
    await expect(authorized).rejects.toMatchObject({ code: "access_denied" });
    await expect(session.client.connections()).rejects.toMatchObject({
      code: "access_denied",
    });
    await session.leave();
  });

  it("loses its grant when the owner revokes it", async () => {
    const { owner, session } = await approvedDevice();
    const [grant] = owner.state.devices.grants;
    owner.devices?.revoke(grant?.id ?? "");
    await expect(
      session.client.call("c-github", "provider.read"),
    ).rejects.toMatchObject({ code: "access_denied" });
    await session.leave();
  });

  it("hears nothing more once the owner ends the session", async () => {
    const { session } = await approvedDevice();
    endHosting();
    await settle();
    await expect(
      session.client.call("c-github", "provider.read"),
    ).rejects.toBeInstanceOf(DeviceError);
    expect(session.guest.status.at).toBe("ended");
  });

  it("drops the grant with the seat", async () => {
    const { owner, session } = await approvedDevice();
    expect(owner.state.devices.grants).toHaveLength(1);
    await session.leave();
    await settle();
    expect(owner.state.devices.grants).toEqual([]);
  });

  it("posts its goodbye before it lets the carriers go", async () => {
    bindPort();
    const bus = new FakeBus();
    const owner = await host(bus);
    const events: string[] = [];
    const seen = (carrier: Carrier, label: string): Carrier => ({
      post: async (text) => {
        events.push(`post ${label}`);
        await carrier.post(text);
      },
      listen: (onText) => carrier.listen(onText),
      close: () => {
        events.push(`close ${label}`);
        carrier.close();
      },
    });
    const open = bus.factory();
    const carriers: CarrierFactory = async (spec, topic, role) => {
      const root = await open(spec, topic, role);
      const below = root.channel;
      if (!below) throw new Error("expected a carrier with seats");
      return {
        ...seen(root, "root"),
        channel: (name: string) => seen(below(name), "seat"),
      };
    };
    const session = await joinAsDevice({
      link: owner.link,
      code: owner.code,
      name: "work laptop",
      carriers,
    });
    await session.leave();
    const goodbye = events.lastIndexOf("post seat");
    const released = events.indexOf("close root");
    expect(goodbye).toBeGreaterThanOrEqual(0);
    expect(released).toBeGreaterThan(goodbye);
  });
});

describe("a device in an invite session", () => {
  it("waits for the owner to let it in, and for the code", async () => {
    const { bus, owner } = await inviteRoom();
    const session = await joinDevice(owner, bus);
    expect(owner.state.guests[0]?.state).toBe("joined");
    await session.leave();
  });

  it("reads the code however the person typed it", async () => {
    const { bus, owner } = await inviteRoom();
    if (owner.code === null) throw new Error("an invite session has a code");
    const typed = owner.code.toLowerCase().replace("-", " ");
    const joining = joinAsDevice({
      link: owner.link,
      code: typed,
      name: "laptop",
      carriers: bus.factory(),
    });
    for (let round = 0; round < 40; round += 1) {
      const asking = owner.state.guests.find((g) => g.state === "asking");
      if (asking) await owner.admit(asking.key);
      await settle(5);
    }
    const session = await joining;
    expect(owner.state.misses).toBe(0);
    expect(owner.state.guests[0]?.state).toBe("joined");
    await session.leave();
  });

  it("refuses a code that cannot be one before anything is contacted", async () => {
    const { bus, owner } = await inviteRoom();
    await expect(
      joinAsDevice({
        link: owner.link,
        code: "hello",
        name: "laptop",
        carriers: bus.factory(),
      }),
    ).rejects.toMatchObject({ code: "bad_code" });
    expect(bus.specs).toHaveLength(1);
    expect(owner.state.misses).toBe(0);
  });

  it("is not seated without the right code", async () => {
    const { bus, owner } = await inviteRoom();
    const joining = joinAsDevice({
      link: owner.link,
      code: "BCDF-GHJK",
      name: "stranger",
      carriers: bus.factory(),
      signal: AbortSignal.timeout(50),
    });
    const aborted = expect(joining).rejects.toMatchObject({ code: "aborted" });
    await settle();
    expect(owner.state.guests).toEqual([]);
    expect(owner.state.misses).toBe(1);
    await aborted;
  });
});

describe("a session that does not offer it", () => {
  it("never seats a device when the owner did not allow devices", async () => {
    bindPort();
    const bus = new FakeBus();
    const owner = await host(bus, { devices: false });
    const joining = joinAsDevice({
      link: owner.link,
      code: owner.code,
      name: "laptop",
      carriers: bus.factory(),
      signal: AbortSignal.timeout(50),
    });
    const aborted = expect(joining).rejects.toMatchObject({ code: "aborted" });
    await settle();
    expect(owner.state.guests).toEqual([]);
    await aborted;
  });

  it("refuses a link that names no relay before contacting anything", async () => {
    bindPort();
    const bus = new FakeBus();
    const owner = await host(bus, { routes: profile("off") });
    const asked = new FakeBus();
    await expect(
      joinAsDevice({
        link: owner.link,
        code: owner.code,
        name: "laptop",
        carriers: asked.factory(),
      }),
    ).rejects.toMatchObject({ code: "no_relay" });
    expect(asked.specs).toEqual([]);
    const direct = await host(new FakeBus(), {
      routes: { addresses: [], ice: [], relay: false, carriers: [] },
    });
    const contacted = new FakeBus();
    await expect(
      joinAsDevice({
        link: direct.link,
        code: direct.code,
        name: "laptop",
        carriers: contacted.factory(),
      }),
    ).rejects.toBeInstanceOf(DeviceJoinError);
    expect(contacted.specs).toEqual([]);
  });

  it("lets a browser join the same session as it always did", async () => {
    bindPort();
    const bus = new FakeBus();
    const net = new FakeNet();
    const owner = await startHosting({
      title: "Team",
      scope: { kind: "vault" },
      policy: "read",
      admission: "open",
      minutes: 30,
      transport: net.transports(),
      routes: profile(),
      carriers: bus.factory(),
      devices: true,
    });
    await settle();
    const guest = await joinLive({
      link: owner.link,
      code: owner.code,
      name: "Ada",
      note: "",
      transport: net.transports(),
      useRoutes: true,
      carriers: bus.factory(),
      unverifiedManual: true,
    });
    for (let i = 0; i < 40 && guest.status.at !== "joined"; i += 1)
      await settle(5);
    expect(guest.status.at).toBe("joined");
    expect(owner.state.guests[0]?.kind).toBe("person");
    // And it cannot make a device's asks.
    const refused = vi.fn();
    guest.onDevice(refused);
    expect(guest.sendDevice({ t: "dev.begin", req: "b1", want: [] })).toBe(
      true,
    );
    await settle();
    expect(refused).toHaveBeenCalledWith({
      t: "dev.error",
      req: "b1",
      error: "access_denied",
    });
    expect(owner.state.devices.pending).toEqual([]);
  });
});
