/** @vitest-environment jsdom */
/** ADR 0196 allows a devices-only session when a connection can be lent. */
import {
  type ConnectionPort,
  bindConnectionPort,
} from "@opensesame/app-core/lib/live/connection-port.js";
import { DeviceBroker } from "@opensesame/app-core/lib/live/device-broker.js";
import { FakeNet } from "@opensesame/app-core/lib/live/live-fakes.js";
import {
  currentHost,
  endHosting,
  leaveLive,
  liveSeams,
  onLiveSessionChange,
} from "@opensesame/app-core/lib/live/session.js";
import { storeSeams } from "@opensesame/app-core/lib/live/transport-store.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import { createItem } from "@opensesame/vault-core";
import {
  act,
  cleanup,
  fireEvent,
  render,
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
import { transportSeams } from "./live-transport-hooks.js";

const github = createItem("account", "GitHub");
github.username = "octo";
withPassword(github, "correct horse battery staple");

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
  panel.getByRole("button", { name: /^Share this vault/ });

async function start(panel: Panel) {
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
    expect(startKey(panel).getAttribute("title")).toBe(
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
