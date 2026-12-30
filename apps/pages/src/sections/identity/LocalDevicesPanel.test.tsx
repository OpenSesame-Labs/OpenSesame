import { kvSet } from "@opensesame/app-core/lib/kv.js";
import {
  readLocalPasskeys,
  revokeLocalPasskey,
} from "@opensesame/app-core/lib/local-credentials.js";
import * as localDevices from "@opensesame/app-core/lib/local-devices.js";
import { notifyLocalIamChange } from "@opensesame/app-core/lib/local-iam-events.js";
import {
  localRequestFixture,
  resetLocalRequest,
  stubNodeArrays,
} from "@opensesame/app-core/lib/local-request.fixture.js";
import { currentLocalIdentitySession } from "@opensesame/app-core/lib/local-sessions.js";
import { lockAllTombs, writeFile } from "@opensesame/app-core/lib/vfs.js";
/** @vitest-environment jsdom */
import {
  type ByRoleOptions,
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from "vitest";
import { vaultHooksSeams } from "../../lib/vault/hooks.js";
import { LocalDevicesPanel } from "./LocalDevicesPanel.js";
import { LocalDirectoryPanel } from "./LocalDirectoryPanel.js";

const {
  LOCAL_DEVICES_PATH,
  readLocalDevices,
  thisDeviceId,
  touchThisDevice,
  updateLocalDevice,
} = localDevices;
const originalVault = { ...vaultHooksSeams };
let fixture: Awaited<ReturnType<typeof localRequestFixture>>;
beforeEach(async () => {
  stubNodeArrays();
  fixture = await localRequestFixture();
  // The panels read the session's tomb from the reactive vault state, so the
  // fixture's tomb is the one that state names.
  Object.assign(vaultHooksSeams, {
    useVault: () => ({ ...originalVault.useVault(), tomb: fixture.tomb }),
    useVaultStore: () => ({ activeTomb: () => fixture.tomb }),
  });
  vi.spyOn(globalThis, "fetch").mockRejectedValue(
    new Error("No network permitted"),
  );
});
afterEach(() => {
  cleanup();
  Object.assign(vaultHooksSeams, originalVault);
  resetLocalRequest();
});
async function findRow(options: ByRoleOptions) {
  const heading = await screen.findByRole("heading", options);
  const row = heading.closest("li");
  if (!row) throw new Error(`Missing list row for ${heading.textContent}`);
  return row;
}

async function openPersonRow() {
  render(
    <MemoryRouter>
      <LocalDirectoryPanel kind="person" />
      <button type="button">Another control</button>
    </MemoryRouter>,
  );
  return findRow({ level: 3, name: "Test person" });
}

function openDevices() {
  return render(
    <MemoryRouter>
      <LocalDevicesPanel tomb={fixture.tomb} />
    </MemoryRouter>,
  );
}

it("revokes a real enrolled passkey and its authentication from Devices without a backend", async () => {
  const personRow = await openPersonRow();
  await userEvent.click(
    within(personRow).getByText("Passkeys", { exact: true }),
  );
  const revoke = await screen.findByRole("button", { name: "Revoke passkey" });
  await userEvent.click(revoke);
  await userEvent.click(screen.getByRole("button", { name: "Keep passkey" }));
  expect(document.activeElement).toBe(revoke);
  expect(await readLocalPasskeys(fixture.tomb)).toHaveLength(1);
  await userEvent.click(revoke);
  await userEvent.click(
    screen.getByRole("button", { name: "Confirm revocation" }),
  );
  // One mark carries the disclosure's status, and the outcome of the action
  // the person just took outranks the empty state (LocalPasskeys.tsx
  // `passkeySurfaceStatus`): idle, because no passkey is left.
  const outcome = await screen.findByRole("img", { name: "Passkey revoked." });
  expect(outcome.className).toContain("status-mark--idle");
  expect(screen.queryByRole("button", { name: "Revoke passkey" })).toBeNull();
  expect(
    screen.queryByRole("button", { name: "Confirm revocation" }),
  ).toBeNull();
  expect(await readLocalPasskeys(fixture.tomb)).toHaveLength(0);
  expect(
    await currentLocalIdentitySession(fixture.tomb, fixture.personId),
  ).toBeNull();
  expect(globalThis.fetch).not.toHaveBeenCalled();
});

it("refreshes an open passkey disclosure after another surface revokes its credential", async () => {
  const personRow = await openPersonRow();
  await userEvent.click(
    await within(personRow).findByText("Passkeys", { exact: true }),
  );
  await screen.findByRole("button", { name: "Revoke passkey" });
  screen.getByRole("button", { name: "Revoke passkey" }).focus();
  const key = (await readLocalPasskeys(fixture.tomb))[0];
  if (!key) throw new Error("Missing credential fixture");
  await act(() =>
    revokeLocalPasskey(fixture.tomb, fixture.personId, key.credentialId),
  );
  await screen.findByRole("img", { name: "No passkeys enrolled." });
  expect(screen.queryByRole("button", { name: "Revoke passkey" })).toBeNull();
  expect(document.activeElement).toBe(
    within(personRow).getByText("Passkeys", { exact: true }),
  );
});

it("distinguishes unreadable credentials from an empty directory and refuses stale controls", async () => {
  const personRow = await openPersonRow();
  await userEvent.click(
    await within(personRow).findByText("Passkeys", { exact: true }),
  );
  await screen.findByRole("button", { name: "Enroll passkey" });
  lockAllTombs();
  await act(async () => {
    window.dispatchEvent(new Event("focus"));
  });
  await waitFor(() =>
    expect(screen.getAllByRole("alert").length).toBeGreaterThan(0),
  );
  expect(screen.getByRole("button", { name: "Enroll passkey" })).toHaveProperty(
    "disabled",
    true,
  );
  expect(
    screen.queryByRole("img", { name: "No passkeys enrolled." }),
  ).toBeNull();
  expect(screen.queryByRole("link", { name: "Create a person" })).toBeNull();
});

it("lists this browser as a device, not people or passkeys", async () => {
  openDevices();
  const row = await findRow({ level: 3 });
  expect(within(row).getByRole("img", { name: "This device" })).toBeTruthy();
  expect(screen.queryByText("Passkeys", { exact: true })).toBeNull();
  expect(screen.queryByRole("heading", { name: "Test person" })).toBeNull();
  // The device you are on can be renamed, never removed.
  expect(within(row).queryByRole("button", { name: /^Remove / })).toBeNull();
  await userEvent.click(within(row).getByRole("button", { name: /^Edit / }));
  expect(document.activeElement).toBe(screen.getByLabelText("Name"));
  expect(screen.queryByLabelText("Platform")).toBeNull();
  await userEvent.clear(screen.getByLabelText("Name"));
  await userEvent.type(screen.getByLabelText("Name"), "Desk laptop");
  await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
  expect(
    await screen.findByRole("heading", { name: "Desk laptop" }),
  ).toBeTruthy();
});

function writeDevices(devices: localDevices.LocalDevice[], revision = 1) {
  return writeFile(
    fixture.tomb,
    LOCAL_DEVICES_PATH,
    new TextEncoder().encode(JSON.stringify({ version: 1, revision, devices })),
  );
}

/** A record an earlier build let a person type in by hand: never seen. */
async function writeHandTyped(name: string): Promise<void> {
  const devices = [
    ...(await touchThisDevice(fixture.tomb)),
    {
      id: "typed-by-hand",
      name,
      platform: "Windows",
      createdAt: new Date().toISOString(),
      lastSeenAt: "",
    },
  ];
  await writeDevices(devices, 9);
}

it("offers no way to invent a device: the list is the browsers that opened the vault", async () => {
  openDevices();
  await screen.findByRole("img", { name: "This device" });
  expect(
    screen.getByRole("region", { name: "This vault's browsers" }),
  ).toBeTruthy();
  expect(
    screen.queryByRole("button", { name: /New device|Register/ }),
  ).toBeNull();
  expect(screen.queryByLabelText("Platform")).toBeNull();
});

it("shows a hand-typed record for what it is, and removes it behind an armed key", async () => {
  await writeHandTyped("Work laptop");
  openDevices();
  const row = await findRow({ name: "Work laptop" });
  expect(
    within(row).getByRole("img", {
      name: "Typed in by hand; no browser opened the vault as it",
    }),
  ).toBeTruthy();
  expect(within(row).queryByRole("button", { name: /^Claim / })).toBeNull();
  const remove = within(row).getByRole("button", {
    name: "Remove Work laptop",
  });
  await userEvent.click(remove);
  await userEvent.click(
    within(row).getByRole("button", { name: "Keep Work laptop" }),
  );
  expect(document.activeElement).toBe(remove);
  expect(await readLocalDevices(fixture.tomb)).toHaveLength(2);
  await userEvent.click(remove);
  await userEvent.click(
    within(row).getByRole("button", { name: "Confirm removing Work laptop" }),
  );
  await waitFor(() =>
    expect(screen.queryByRole("heading", { name: "Work laptop" })).toBeNull(),
  );
  const stored = await readLocalDevices(fixture.tomb);
  expect(stored.map((device) => device.id)).toEqual([thisDeviceId()]);
  // The row left with the key that had focus; focus lands on the reload key.
  await waitFor(() =>
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Reload browsers" }),
    ),
  );
});

it("renames a seen device whose stored platform is empty", async () => {
  const now = new Date().toISOString();
  await writeDevices([
    {
      id: "old-box",
      name: "Old box",
      platform: "",
      createdAt: now,
      lastSeenAt: now,
    },
  ]);
  openDevices();
  const row = await findRow({ name: "Old box" });
  await userEvent.click(
    within(row).getByRole("button", { name: "Edit Old box" }),
  );
  expect(screen.queryByLabelText("Platform")).toBeNull();
  await userEvent.clear(screen.getByLabelText("Name"));
  await userEvent.type(screen.getByLabelText("Name"), "Attic box");
  const save = screen.getByRole("button", { name: "Save changes" });
  expect(save).toHaveProperty("disabled", false);
  await userEvent.click(save);
  expect(
    await screen.findByRole("heading", { name: "Attic box" }),
  ).toBeTruthy();
});

it("follows a change made on another surface and reloads on demand", async () => {
  openDevices();
  await screen.findByRole("img", { name: "This device" });
  await act(() =>
    updateLocalDevice(fixture.tomb, thisDeviceId(), { name: "Studio Mac" }),
  );
  expect(
    await screen.findByRole("heading", { name: "Studio Mac" }),
  ).toBeTruthy();
  await userEvent.click(
    screen.getByRole("button", { name: "Reload browsers" }),
  );
  expect(screen.getByRole("heading", { name: "Studio Mac" })).toBeTruthy();
});

const FULL = /Your device list is full/;

/** Open the vault as another browser from here on; restored after the test. */
function becomeAnotherBrowser() {
  const previous = thisDeviceId();
  kvSet("opensesame.this-device-id", crypto.randomUUID());
  onTestFinished(() => kvSet("opensesame.this-device-id", previous));
}

/** Browsers that opened the vault before, as their records stand. */
async function writeBrowsers(names: readonly string[]) {
  const now = new Date().toISOString();
  const devices = names.map((name, index) => ({
    id: `browser-${index}`,
    name,
    platform: "Linux",
    createdAt: now,
    lastSeenAt: now,
  }));
  await writeDevices(devices);
}

async function fillTheList() {
  await writeBrowsers(
    Array.from({ length: 63 }, (_, index) => `Device ${index}`),
  );
  await touchThisDevice(fixture.tomb);
}

it("says so when a full list leaves this browser unlisted, and lists it once a slot frees", async () => {
  await fillTheList();
  becomeAnotherBrowser();
  openDevices();
  expect(await screen.findByRole("img", { name: FULL })).toBeTruthy();
  expect(await readLocalDevices(fixture.tomb)).toHaveLength(64);

  const row = await findRow({ name: "Device 5" });
  await userEvent.click(
    within(row).getByRole("button", { name: "Remove Device 5" }),
  );
  await userEvent.click(
    within(row).getByRole("button", { name: "Confirm removing Device 5" }),
  );
  await waitFor(() =>
    expect(screen.queryByRole("heading", { name: "Device 5" })).toBeNull(),
  );
  // Reload touches again: the freed slot lists this browser.
  await userEvent.click(
    screen.getByRole("button", { name: "Reload browsers" }),
  );
  expect(await screen.findByRole("img", { name: "This device" })).toBeTruthy();
  expect(screen.queryByRole("img", { name: FULL })).toBeNull();
});

it("does not call a list full when this browser is merely missing from it", async () => {
  await writeBrowsers(["Studio Mac"]);
  // A read that lands before this browser's touch shows a list without it.
  vi.spyOn(localDevices, "touchThisDevice").mockImplementation((tomb) =>
    localDevices.readLocalDevices(tomb),
  );
  becomeAnotherBrowser();
  openDevices();
  expect(
    await screen.findByRole("heading", { name: "Studio Mac" }),
  ).toBeTruthy();
  expect(screen.queryByRole("img", { name: FULL })).toBeNull();
});

it("clears a read error once a later read lands", async () => {
  vi.spyOn(localDevices, "touchThisDevice").mockRejectedValueOnce(
    new Error("storage briefly unavailable"),
  );
  openDevices();
  const readError = /Could not read devices/;
  expect(await screen.findByRole("img", { name: readError })).toBeTruthy();
  await act(async () => {
    notifyLocalIamChange();
  });
  await waitFor(() =>
    expect(screen.queryByRole("img", { name: readError })).toBeNull(),
  );
  // The read's own result is on screen, not a loading state.
  expect(screen.queryByRole("img", { name: "Loading browsers…" })).toBeNull();
});
