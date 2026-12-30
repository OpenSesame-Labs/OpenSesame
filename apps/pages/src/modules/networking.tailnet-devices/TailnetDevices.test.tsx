/** @vitest-environment jsdom */

import { registerContributionForTest } from "@opensesame/app-core/lib/contributions.js";
import { tailnetAdminSeams } from "@opensesame/app-core/lib/tailnet-admin/client.js";
import {
  TailnetAdminError,
  tailnetErrorText,
} from "@opensesame/app-core/lib/tailnet-admin/errors.js";
import { tailscaleKindPrefix } from "@opensesame/app-core/lib/tailscale-key-prefix.js";
import { TAILNET_DEVICES_TARGETS } from "@opensesame/app-core/tutorial/registry/tailnet-devices-catalog.js";
import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { stubPointer } from "../../lib/use-narrow.test-support.js";
import {
  fakeDaemon,
  originalSeams,
  pairedClient,
  pending,
  router,
  rowOf,
  wireDevice,
} from "./fake-daemon.test-support.js";
import { TailnetDevices } from "./TailnetDevices.js";

// The panel and its add key are tutorial targets the module declares on activation.
let undeclare: Array<() => void> = [];
beforeEach(() => {
  undeclare = TAILNET_DEVICES_TARGETS.map((target) =>
    registerContributionForTest("tutorial-target", target),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  cleanup();
  Object.assign(tailnetAdminSeams, originalSeams);
  for (const revoke of undeclare) revoke();
});

describe("Tailnet devices", () => {
  it.each([false, true])(
    "offers pairing alone without a daemon (touch %s)",
    async (touch) => {
      stubPointer(touch);
      tailnetAdminSeams.pairing = () => null;
      tailnetAdminSeams.subscribe = () => () => undefined;
      tailnetAdminSeams.vaultReady = () => true;
      tailnetAdminSeams.eligible = () => true;
      const admin = pairedClient(fakeDaemon([]));
      tailnetAdminSeams.pairing = () => null;
      render(<TailnetDevices admin={admin} />);
      expect(
        screen.getByRole("img", {
          name: "Connect a device manager first.",
        }),
      ).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Add a device" })).toBeNull();
      await userEvent.click(
        screen.getByRole("button", { name: "Connect a device manager" }),
      );
      expect(
        screen.getByRole("dialog", { name: "Connect a device manager" }),
      ).toBeTruthy();
      expect(document.activeElement).toBe(
        touch
          ? within(screen.getByRole("dialog")).getByTitle("Close")
          : screen.getByLabelText("Pairing code"),
      );
    },
  );

  it("refreshes external changes only while the paired view is visible", async () => {
    const daemon = fakeDaemon([router()]);
    render(<TailnetDevices admin={pairedClient(daemon)} />);
    await screen.findByRole("heading", { name: "router" });
    const calls = daemon.calls.length;
    const visibility = vi.spyOn(document, "visibilityState", "get");
    vi.useFakeTimers();
    try {
      const show = (state: DocumentVisibilityState) => {
        visibility.mockReturnValue(state);
        document.dispatchEvent(new Event("visibilitychange"));
      };
      await act(async () => {
        show("hidden");
        await vi.advanceTimersByTimeAsync(120_000);
      });
      expect(daemon.calls).toHaveLength(calls);
      await act(async () => show("visible"));
      expect(daemon.calls).toHaveLength(calls * 2);
      daemon.devices.push(pending());
      await act(async () => {
        await vi.advanceTimersByTimeAsync(59_999);
      });
      expect(daemon.calls).toHaveLength(calls * 2);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1);
      });
      expect(daemon.calls).toHaveLength(calls * 3);
      expect(screen.getByRole("heading", { name: "sams-phone" })).toBeTruthy();
    } finally {
      visibility.mockRestore();
      vi.useRealTimers();
    }
  });

  it("lists the tailnet's real devices, waiting ones first, with what needs someone", async () => {
    const daemon = fakeDaemon([router(), pending()]);
    render(<TailnetDevices admin={pairedClient(daemon)} />);
    await screen.findByRole("heading", { name: "sams-phone" });
    const headings = screen
      .getAllByRole("heading", { level: 3 })
      .map((h) => h.textContent);
    expect(headings.slice(0, 2)).toEqual(["sams-phone", "router"]);
    const phone = within(rowOf("sams-phone"));
    expect(
      phone.getByRole("img", { name: "Waiting for approval" }),
    ).toBeTruthy();
    expect(phone.getByRole("img", { name: "Never seen" })).toBeTruthy();
    const routerRow = within(rowOf("router"));
    expect(
      routerRow.getByRole("img", { name: "2 routes waiting for approval" }),
    ).toBeTruthy();
    expect(
      routerRow.getByRole("img", { name: "Update available" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Needs attention 2" }),
    ).toBeTruthy();
  });

  it("approves a waiting device through the daemon and lands on its settings key", async () => {
    const daemon = fakeDaemon([pending()]);
    render(<TailnetDevices admin={pairedClient(daemon)} />);
    await screen.findByRole("heading", { name: "sams-phone" });
    await userEvent.click(
      screen.getByRole("button", { name: "Approve sams-phone" }),
    );
    await waitFor(() =>
      expect(
        within(rowOf("sams-phone")).queryByRole("img", {
          name: "Waiting for approval",
        }),
      ).toBeNull(),
    );
    expect(daemon.calls).toContainEqual({
      method: "POST",
      path: "/v1/tailnet/devices/nPHONE/authorized",
      body: { authorized: true },
    });
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole("button", { name: "Settings for sams-phone" }),
      ),
    );
  });

  it("removes a device only on the armed second press; keep disarms and returns focus", async () => {
    const daemon = fakeDaemon([router()]);
    render(<TailnetDevices admin={pairedClient(daemon)} />);
    await screen.findByRole("heading", { name: "router" });
    const remove = screen.getByRole("button", {
      name: "Remove router from the tailnet",
    });
    await userEvent.click(remove);
    expect(daemon.calls.some((c) => c.method === "DELETE")).toBe(false);
    await userEvent.click(screen.getByRole("button", { name: "Keep router" }));
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Remove router from the tailnet" }),
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Remove router from the tailnet" }),
    );
    await userEvent.click(
      screen.getByRole("button", {
        name: "Confirm removing router from the tailnet",
      }),
    );
    await waitFor(() =>
      expect(screen.queryByRole("heading", { name: "router" })).toBeNull(),
    );
    expect(daemon.calls).toContainEqual({
      method: "DELETE",
      path: "/v1/tailnet/devices/nROUTER",
      body: null,
    });
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole("button", { name: "Add a device" }),
      ),
    );
  });

  it("adds a device: mints a real auth key and shows it once with the join command", async () => {
    const daemon = fakeDaemon([router()]);
    render(<TailnetDevices admin={pairedClient(daemon)} />);
    await screen.findByRole("heading", { name: "router" });
    await userEvent.click(screen.getByRole("button", { name: "Add a device" }));
    const sheet = within(screen.getByRole("dialog", { name: "Add a device" }));
    await userEvent.type(sheet.getByLabelText("Description"), "sams phone");
    await userEvent.click(sheet.getByRole("button", { name: "7 days" }));
    await userEvent.click(sheet.getByRole("switch", { name: "Reusable" }));
    await userEvent.click(
      sheet.getByRole("button", { name: "Mint an auth key" }),
    );
    const minted = await waitFor(() => {
      const key = daemon.mintedAuthKey;
      if (key === null) throw new Error("auth key was not minted");
      return key;
    });
    expect(await sheet.findByDisplayValue(minted)).toBeTruthy();
    expect(
      sheet.getByDisplayValue(`tailscale up --auth-key=${minted}`),
    ).toBeTruthy();
    expect(daemon.calls).toContainEqual({
      method: "POST",
      path: "/v1/tailnet/keys",
      body: {
        description: "sams phone",
        reusable: true,
        ephemeral: false,
        preauthorized: true,
        tags: [],
        expiry_seconds: 604800,
      },
    });
    await userEvent.click(sheet.getByRole("button", { name: "Done" }));
    expect(
      screen.queryByDisplayValue(new RegExp(tailscaleKindPrefix("auth"))),
    ).toBeNull();
    expect(
      await screen.findByRole("heading", { name: "sams phone" }),
    ).toBeTruthy();
  });

  it("an OAuth daemon mints tagged keys only, and says so before asking", async () => {
    const daemon = fakeDaemon([router()]);
    daemon.credential = "oauth";
    render(<TailnetDevices admin={pairedClient(daemon)} />);
    await screen.findByRole("heading", { name: "router" });
    await userEvent.click(screen.getByRole("button", { name: "Add a device" }));
    const sheet = within(screen.getByRole("dialog", { name: "Add a device" }));
    expect(
      sheet.getByRole("img", {
        name: "This connection can only create keys with tags",
      }),
    ).toBeTruthy();
    expect(
      sheet.getByRole("button", { name: "Mint an auth key" }),
    ).toHaveProperty("disabled", true);
    await userEvent.type(sheet.getByLabelText("Tags"), "ci");
    expect(
      sheet.getByRole("button", { name: "Mint an auth key" }),
    ).toHaveProperty("disabled", false);
  });

  it("settings send only what changed: name, tags and the exit node", async () => {
    const daemon = fakeDaemon([router()]);
    render(<TailnetDevices admin={pairedClient(daemon)} />);
    await screen.findByRole("heading", { name: "router" });
    await userEvent.click(
      screen.getByRole("button", { name: "Settings for router" }),
    );
    const sheet = within(
      screen.getByRole("dialog", { name: "Settings for router" }),
    );
    const name = sheet.getByLabelText("Name");
    await userEvent.clear(name);
    await userEvent.type(name, "edge-01");
    await userEvent.type(sheet.getByLabelText("Tags"), "tag:edge");
    await userEvent.click(sheet.getByRole("switch", { name: "Exit node" }));
    await userEvent.click(sheet.getByRole("button", { name: "Save changes" }));
    await screen.findByRole("heading", { name: "edge-01" });
    const changes = daemon.calls
      .filter((c) => c.method === "POST")
      .map((c) => [c.path, c.body]);
    expect(changes).toEqual([
      ["/v1/tailnet/devices/nROUTER/name", { name: "edge-01" }],
      ["/v1/tailnet/devices/nROUTER/tags", { tags: ["tag:edge"] }],
      [
        "/v1/tailnet/devices/nROUTER/routes",
        { enabled_routes: ["0.0.0.0/0", "::/0"] },
      ],
    ]);
  });

  it("a read pairing sees the tailnet and changes nothing", async () => {
    render(
      <TailnetDevices admin={pairedClient(fakeDaemon([pending()]), "read")} />,
    );
    await screen.findByRole("heading", { name: "sams-phone" });
    expect(screen.queryByRole("button", { name: "Add a device" })).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Approve sams-phone" }),
    ).toBeNull();
    expect(screen.queryByRole("button", { name: /Remove/ })).toBeNull();
  });

  it.each([
    [502, "tailscale_credential_refused"],
    [401, "tailnet_pairing_required"],
  ] as const)("reports %s %s in the device alert", async (status, error) => {
    const daemon = fakeDaemon([router()]);
    daemon.refuse = {
      path: "/v1/tailnet/devices",
      status,
      body: { error },
    };
    render(<TailnetDevices admin={pairedClient(daemon)} />);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain(
      tailnetErrorText(new TailnetAdminError(error)),
    );
  });

  it("filters to what needs someone", async () => {
    render(
      <TailnetDevices
        admin={pairedClient(
          fakeDaemon([
            pending(),
            wireDevice({ id: "nOK", name: "fine.tail4c2e.ts.net" }),
          ]),
        )}
      />,
    );
    await screen.findByRole("heading", { name: "fine" });
    await userEvent.click(
      screen.getByRole("button", { name: "Needs attention 1" }),
    );
    expect(screen.queryByRole("heading", { name: "fine" })).toBeNull();
    expect(screen.getByRole("heading", { name: "sams-phone" })).toBeTruthy();
  });
});
