/** @vitest-environment jsdom */
/** ADR 0196 allows a devices-only session when a connection can be lent. */

import {
  type ConnectionPort,
  bindConnectionPort,
} from "@opensesame/app-core/lib/live/connection-port.js";
import { DeviceBroker } from "@opensesame/app-core/lib/live/device-broker.js";
import { deferred } from "@opensesame/app-core/lib/live/live-clock.fixture.js";
import { FakeNet } from "@opensesame/app-core/lib/live/live-fakes.js";
import type { CarrierFactory } from "@opensesame/app-core/lib/live/rendezvous.js";
import { linkRoutes } from "@opensesame/app-core/lib/live/routes.js";
import {
  currentHost,
  currentHostCarriers,
  endHosting,
  leaveLive,
  liveSeams,
  onLiveSessionChange,
} from "@opensesame/app-core/lib/live/session.js";
import { DIRECT_TRANSPORT } from "@opensesame/app-core/lib/live/transport.js";
import { storeSeams } from "@opensesame/app-core/lib/live/transport-store.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import { createItem } from "@opensesame/vault-core";
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  waitFor,
  within,
} from "@testing-library/react";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
} from "vitest";
import { vaultHooksSeams } from "../../lib/vault/hooks.js";
import { withPassword } from "../../sections/vault/account.test-support.js";
import { LiveSharePanel } from "./LiveSharePanel.js";
import { clearJoinDraft, liveUiSeams } from "./live-hooks.js";
import { liveItemPickerCheckboxName } from "./live-item-picker-test.js";
import { withCarrier, withoutCarrier } from "./live-transport-edits.js";
import {
  type Edit,
  transportSeams,
  useLiveTransport,
} from "./live-transport-hooks.js";

const github = createItem("account", "GitHub");
github.username = "octo";
withPassword(github, "correct horse battery staple");

const opened: string[] = [];
const carriers: CarrierFactory = (spec) => {
  opened.push(`${spec.kind} ${spec.url}`);
  return new Promise<never>(() => undefined);
};

let seal: Promise<void> | undefined;
const files = new Map<string, Uint8Array>();
const memory = {
  refresh: async () => undefined,
  read: async (tomb: string) => {
    const bytes = files.get(tomb);
    if (!bytes) {
      const { VfsError } = await import("@opensesame/app-core/lib/vfs.js");
      throw new VfsError("not-found", "none");
    }
    return bytes;
  },
  write: async (tomb: string, bytes: Uint8Array) => {
    await seal;
    files.set(tomb, bytes);
  },
};

const port: ConnectionPort = {
  list: () => [
    {
      id: "c-github",
      label: "GitHub (work)",
      provider: "github",
      operations: ["provider.read"],
    },
  ],
  invoke: async () => ({ label: "x", items: [] }),
};

function replace<T extends object>(seam: T, change: Partial<T>) {
  const original = { ...seam };
  Object.assign(seam, change);
  onTestFinished(() => {
    Object.assign(seam, original);
  });
}
beforeEach(() => {
  files.clear();
  seal = undefined;
  opened.length = 0;

  replace(transportSeams, { tomb: () => "personal" });
  replace(storeSeams, memory);
  replace(vaultHooksSeams, {
    useVault: () => ({
      ...vaultStore.getSnapshot(),
      status: "unlocked" as const,
      items: [github],
    }),
    useCopySecret: () => async () => "copied" as const,
  });
  replace(liveSeams, { items: () => [github] });
  replace(liveUiSeams, {
    carriers,
    transport: new FakeNet().transports(),
    joinUrl: () => "https://example.test/OpenSesame/",
  });
});

afterEach(() => {
  clearJoinDraft();
  leaveLive();
  endHosting();
  cleanup();
});
async function form() {
  const { container } = render(<LiveSharePanel />);
  // The form lives under Advanced now; a person unfolds it to use it.
  const advanced = container.querySelector("details");
  if (advanced) advanced.open = true;
  const panel = within(container);
  await panel.findByRole("img", { name: /^Direct/ });
  fireEvent.change(panel.getByLabelText("Session name"), {
    target: { value: "Team" },
  });
  return panel;
}

type Panel = ReturnType<typeof within>;
const choose = (panel: Panel, label: string, option: string) => {
  const select = panel.getByLabelText(label);
  const picked = within(select).getByRole("option", { name: option });
  fireEvent.change(select, {
    target: { value: picked.getAttribute("value") },
  });
};

const startKey = (panel: Panel) =>
  panel.getByRole("button", { name: "Share this vault" });

async function start(panel: Panel, release?: () => void) {
  type Host = NonNullable<ReturnType<typeof currentHost>>;
  const started = new Promise<Host>((resolve) => {
    const stop = onLiveSessionChange(() => {
      const host = currentHost();
      if (host) {
        stop();
        resolve(host);
      }
    });
    onTestFinished(stop);
  });
  await act(async () => {
    fireEvent.click(startKey(panel));
    release?.();
    await started;
  });
  return started;
}

async function withItem() {
  const panel = await form();
  choose(panel, "Share", "Chosen items");
  fireEvent.click(
    panel.getByRole("checkbox", { name: liveItemPickerCheckboxName(github) }),
  );
  return panel;
}
describe("where there is nothing to lend", () => {
  it("draws no choice about devices, and no way to share nothing", async () => {
    const panel = await form();
    expect(panel.queryByLabelText("Devices")).toBeNull();
    expect(panel.queryByRole("option", { name: "Nothing" })).toBeNull();
    const host = await start(panel);
    expect(host.devices).toBeNull();
  });
});

describe("where there is a connection to lend", () => {
  beforeEach(() => bindConnectionPort(port));

  it("starts a session that shares nothing of the vault and lets devices ask", async () => {
    const panel = await form();
    expect(panel.getByLabelText("Devices")).toBeTruthy();
    choose(panel, "Share", "Nothing");
    // Nothing shared and nothing asked: the key says what is missing.
    const disabled = panel.getByRole("button", { name: /^Share this vault/ });
    expect(disabled.getAttribute("title")).toBe(
      "Share this vault. Share an item, or let devices ask",
    );
    choose(panel, "Devices", "May ask");
    const host = await start(panel);
    expect(host.devices).toBeInstanceOf(DeviceBroker);
    // The vault is not in the catalog of a session that shares nothing.
    expect(host.state.guests.length).toBe(0);
  });

  it.each([
    ["lets devices ask beside shared items", true],
    ["does not let devices ask unless they are asked about", false],
  ] as const)("%s", async (_, ask) => {
    const panel = await withItem();
    if (ask) choose(panel, "Devices", "May ask");
    const { devices } = await start(panel);
    if (ask) expect(devices).toBeInstanceOf(DeviceBroker);
    else expect(devices).toBeNull();
  });
});

// ADR 0150: the Routes panel and form hold separate snapshots of one profile.
describe("a session started right after a route was added", () => {
  function saveProfile(profile: string) {
    files.set("personal", new TextEncoder().encode(profile));
  }
  const direct = { ice: [], relay: false, carriers: [] };
  const ntfy = {
    ice: [],
    relay: false,
    carriers: [{ kind: "ntfy", url: "https://ntfy.sh" }],
  };

  const nostr = { kind: "nostr", url: "wss://relay.example.com" } as const;
  const mqtt = { kind: "mqtt", url: "wss://broker.example.com" } as const;
  const add: Edit = (now) => withCarrier(now, nostr);
  const remove: Edit = (now) => withoutCarrier(now, nostr);
  const another: Edit = (now) => withCarrier(now, mqtt);

  it.each([
    [
      "starts with the carrier, though the seal behind the Routes panel is still out",
      [add],
      [nostr],
    ],
    [
      "starts with every route when more than one edit is queued behind the seal",
      [add, another],
      [nostr, mqtt],
    ],
    [
      "waits for clearing the last carrier and never substitutes another relay",
      [remove],
      [],
    ],
  ] as const)("%s", async (_, edits, expected) => {
    const panel = await withItem();
    const { result } = renderHook(() => useLiveTransport());
    await waitFor(() => expect(result.current.loaded).toBe(true));
    if (!expected.length)
      await act(async () => {
        await result.current.change(add);
      });
    const gate = deferred();
    seal = gate.promise;
    onTestFinished(gate.release);
    const writes: Promise<string | null>[] = [];
    act(() => {
      for (const edit of edits) writes.push(result.current.change(edit));
    });
    expect(result.current.transport.carriers).toEqual(expected);
    if (expected.length) expect(files.size).toBe(0);
    const host = await start(panel, gate.release);
    await Promise.all(writes);
    if (!expected.length) expect(linkRoutes(host.link)).toEqual(direct);
    expect(
      currentHostCarriers()?.states.map((state) => state.spec) ?? [],
    ).toEqual(expected);
    await waitFor(() =>
      expect(opened.slice().sort()).toEqual(
        expected.map((c) => `${c.kind} ${c.url}`).sort(),
      ),
    );
  });

  it.each([false, true])(
    "starts direct with manual codes when no carrier is configured (saved=%s)",
    async (saved) => {
      if (saved) saveProfile(JSON.stringify(DIRECT_TRANSPORT));
      const panel = await withItem();
      expect(panel.getByRole("img", { name: /^Direct only$/ })).toBeTruthy();
      const host = await start(panel);
      expect(linkRoutes(host.link)).toEqual(direct);
      expect(currentHostCarriers()?.states ?? []).toEqual([]);
      expect(opened).toEqual([]);
      expect(files.size).toBe(saved ? 1 : 0);
      expect(panel.queryByText("correct horse battery staple")).toBeNull();
    },
  );
  it("uses an explicitly saved ntfy carrier without substituting a different service", async () => {
    saveProfile(JSON.stringify(ntfy));
    const host = await start(await withItem());
    expect(linkRoutes(host.link)).toEqual(ntfy);
    await waitFor(() => expect(opened).toEqual(["ntfy https://ntfy.sh"]));
  });
  it("says why when the saved profile has become unusable, and starts nothing", async () => {
    const panel = await withItem();
    saveProfile('{"relay": true, "ice": [');
    fireEvent.click(startKey(panel));
    expect(
      await panel.findByRole("img", { name: "The profile is not valid JSON." }),
    ).toBeTruthy();
    expect(currentHost()).toBeNull();
  });
});
