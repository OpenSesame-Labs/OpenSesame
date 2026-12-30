import { afterEach, expect } from "vitest";
import { LiveGuest } from "./guest.js";
import { type Admission, LiveHost } from "./host.js";
import { settle } from "./live-clock.fixture.js";
import { FakeNet } from "./live-fakes.js";
import type { Catalog, SharePolicy } from "./messages.js";

type SavedWrite = Readonly<{
  item: string;
  field: string;
  value: string;
}>;
export const SECRET_VALUE = "correct horse battery staple";

function catalog(policy: SharePolicy = "read"): Catalog {
  return {
    title: "Team vault",
    policy,
    expiresAt: Date.now() + 60_000,
    items: [
      {
        id: "item-1",
        name: "GitHub",
        type: "account",
        fields: [
          {
            key: "username",
            label: "Username",
            concealed: false,
            value: "octo",
          },
          { key: "password", label: "Password", concealed: true, value: null },
        ],
      },
    ],
  };
}

type Room = { net: FakeNet; host: LiveHost };
type RoomOptions = {
  admission?: Admission;
  policy?: SharePolicy;
  writer?: boolean;
};

const hosts: LiveHost[] = [];
afterEach(() => {
  for (const host of hosts.splice(0)) host.end();
});

export async function room(options: RoomOptions = {}) {
  const writes: SavedWrite[] = [];
  const writeField = async (item: string, field: string, value: string) => {
    if (item !== "item-1" || field !== "password") return false;
    writes.push({ item, field, value });
    return true;
  };

  const net = new FakeNet();
  const base = {
    admission: options.admission ?? "invite",
    expiresAt: Date.now() + 60_000,
    catalog: () => catalog(options.policy),
    readField: async (item, field) =>
      item === "item-1" && field === "password" ? SECRET_VALUE : null,
    transport: net.transport(),
  } satisfies Parameters<typeof LiveHost.start>[0];
  const host = await LiveHost.start(
    options.writer ? { ...base, writeField } : base,
  );
  hosts.push(host);
  return { net, host, writes };
}

export function guest(r: Room, code: string | null, name = "Ada"): LiveGuest {
  return new LiveGuest({
    link: r.host.link,
    code,
    name,
    note: "from design",
    transport: r.net.transport(),
  });
}

/** The whole handshake: request code over, reply code back. */
export async function pair(r: Room, g: LiveGuest): Promise<void> {
  const request = await g.start();
  const received = await r.host.receive(request);
  if (received.kind !== "guest") throw new Error(received.kind);
  await r.host.admit(received.key);
  const reply = r.host.state.guests.find((x) => x.key === received.key)?.reply;
  expect(await g.accept(reply ?? "")).toBe(true);
  await settle();
}
