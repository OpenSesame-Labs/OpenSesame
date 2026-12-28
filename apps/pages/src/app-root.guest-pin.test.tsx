/** @vitest-environment jsdom */
/** @vitest-environment-options {"url":"https://pwa.example.test/OpenSesame/"} */
import { File } from "node:buffer";
import { webcrypto } from "node:crypto";
import { configureHost, host } from "@opensesame/app-core/host.js";
import { webLocksDouble } from "@opensesame/app-core/lib/__tests__/web-locks-double.js";
import { compositionStore } from "@opensesame/app-core/lib/capabilities/store.js";
import { DECOY_SCRATCH_TOMB } from "@opensesame/app-core/lib/duress/store/decoy-scratch.js";
import {
  FRESH_GUEST_SIGN_OUT_MESSAGE,
  guestAuthSeams,
} from "@opensesame/app-core/lib/guest-auth.js";
import {
  takeCapturedInvite,
  watchInviteArrivals,
} from "@opensesame/app-core/lib/join/invite.js";
import { kvFlush, kvForgetAll, kvGet } from "@opensesame/app-core/lib/kv.js";
import { listNotices } from "@opensesame/app-core/lib/notices.js";
import {
  fixture,
  restoreOriginPublicationFixture,
} from "@opensesame/app-core/lib/origin-file-publication-custody.test-support.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import { unlockMethodsSeams } from "@opensesame/app-core/lib/vault/unlock-methods.js";
import {
  HEADER_PATH,
  PERSONAL_TOMB,
  tombFileKey,
  vfsFlush,
} from "@opensesame/app-core/lib/vfs.js";
import { createMemoryStorage } from "@opensesame/app-core/memory-storage.js";
import { overlapCast } from "@opensesame/os-domain";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useSyncExternalStore } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App, type AppSlots } from "./App.js";
import { unlockCeremonyStore } from "./lib/unlock-ceremony-store.js";
import { UnlockMethodsPanel } from "./sections/settings/UnlockMethodsPanel.js";

const slots: Partial<AppSlots> = {
  hasAuthResponse: () => false,
  // Bind App directly to the real publisher; no synthetic vault snapshots.
  useVault: () =>
    useSyncExternalStore(vaultStore.subscribe, vaultStore.getSnapshot),
  useTheme: () => {},
  useSessionGuards: () => {},
  useShellReady: () => true,
  useRouteContributions: () => [],
  useShellWrappers: () => [],
  useUnlockEffects: () => [],
  recoverPendingFederatedLink: () => {},
  AppShell: ({ children }) => <main>{children}</main>,
  SettingsSection: UnlockMethodsPanel,
  UnlockScreen: () => <p>Vault is locked</p>,
};

beforeEach(async () => {
  compositionStore.resetForTest();
  unlockCeremonyStore.reset();
  vaultStore.lock();
  await vaultStore.flushPendingWrites();
  await vfsFlush();
  await kvFlush();
  kvForgetAll();
  vi.stubGlobal("crypto", webcrypto);
  vi.stubGlobal("File", File);
  vi.stubGlobal("navigator", { locks: webLocksDouble(), onLine: true });
  const origin = fixture();
  // The real browser inventory ports require the same complete native provider
  // as originFiles. The custody fixture already owns genuine sealed bytes;
  // add its directory enumeration rather than replacing custody or crypto.
  Object.assign(origin.root, {
    async *keys() {
      yield* origin.files.keys();
    },
  });
  vi.stubGlobal("navigator", {
    locks: webLocksDouble(),
    onLine: true,
    storage: { getDirectory: async () => origin.directory },
  });
  configureHost({
    ...host(),
    storage: { local: createMemoryStorage(), session: createMemoryStorage() },
  });
  vaultStore.prepareGuestUnlock();
  await vaultStore.createGuest();
});
afterEach(async () => {
  cleanup();
  vaultStore.lock();
  await vaultStore.flushPendingWrites();
  await vfsFlush();
  await kvFlush();
  kvForgetAll();
  unlockCeremonyStore.reset();
  compositionStore.resetForTest();
  restoreOriginPublicationFixture();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
async function settings() {
  const view = render(
    <MemoryRouter initialEntries={["/settings/security"]}>
      <App slots={slots} />
    </MemoryRouter>,
  );
  await screen.findByText("Authenticator app", { selector: ".sw__name" });
  return view;
}
async function openAuthenticator() {
  const row = screen
    .getByText("Authenticator app", { selector: ".sw__name" })
    .closest(".sw--method");
  if (!row || !(row instanceof HTMLElement))
    throw new Error("Missing authenticator row");
  await userEvent.click(within(row).getByRole("button", { name: "Add" }));
  return screen.getByRole("dialog", { name: "Authenticator app" });
}

it("keeps the original root dialog and three-step rail when guest passkey enrollment makes the same vault durable", async () => {
  const original = vaultStore.getSnapshot();
  expect(original).toMatchObject({
    status: "unlocked",
    // Each guest opens its own isolated tomb.
    tomb: expect.stringMatching(/^guest_[0-9a-f-]{36}$/u),
    guest: true,
    decoy: false,
  });
  await settings();
  const dialog = await openAuthenticator();
  expect(within(dialog).getByText("1 · Key")).toBeTruthy();
  expect(within(dialog).getByText("3 · Confirm")).toBeTruthy();
  // Only stand in for the platform authenticator. The store wraps, persists
  // and reopens the same guest vault.
  const bytes = (size: number) => crypto.getRandomValues(new Uint8Array(size));
  const prf = bytes(32);
  vi.spyOn(unlockMethodsSeams, "createPasskeyUnlockCeremony").mockResolvedValue(
    {
      credential: overlapCast({ rawId: bytes(16).buffer }),
      prfOutput: prf.slice().buffer,
      prfSalt: bytes(32),
      userId: bytes(16),
    },
  );
  vi.spyOn(unlockMethodsSeams, "getPasskeyUnlockCeremony").mockResolvedValue(
    prf.slice().buffer,
  );
  const submit = within(dialog).getByRole("button", { name: "Create passkey" });
  expect(submit).toHaveProperty("disabled", false);
  await userEvent.click(submit);
  await waitFor(() => {
    expect(vaultStore.getSnapshot().header?.unlocks?.passkey).toBeDefined();
    expect(vaultStore.getSnapshot().guest).toBe(false);
  });
  expect(
    await screen.findByRole("img", { name: "Scan to add vault MFA" }),
  ).toBeTruthy();
  expect(screen.getByRole("dialog", { name: "Authenticator app" })).toBe(
    dialog,
  );
  expect(
    dialog.querySelector(".steps__seg.is-now .steps__label")?.textContent,
  ).toBe("2 · Scan");
  expect(
    dialog.querySelector(".steps__seg.is-done .steps__label")?.textContent,
  ).toBe("1 · Key");
  expect(within(dialog).getByText("3 · Confirm")).toBeTruthy();
  const promoted = vaultStore.getSnapshot();
  expect(promoted).toMatchObject({
    status: "unlocked",
    tomb: original.tomb,
    guest: false,
    decoy: false,
  });
  expect(kvGet(tombFileKey(original.tomb, HEADER_PATH))).toContain('"passkey"');
  await userEvent.click(within(dialog).getByRole("button", { name: "Close" }));
  act(() => vaultStore.lock());
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByText("Vault is locked")).toBeTruthy();
  await act(async () => {
    await vaultStore.unlockWithPasskey();
  });
  expect(vaultStore.getSnapshot()).toMatchObject({
    status: "unlocked",
    tomb: original.tomb,
    guest: false,
  });
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("leaves cancelled passkey enrollment uncommitted in the same guest ceremony", async () => {
  await settings();
  const dialog = await openAuthenticator();
  const ceremony = vi
    .spyOn(unlockMethodsSeams, "createPasskeyUnlockCeremony")
    .mockRejectedValue(new DOMException("Cancelled", "NotAllowedError"));
  const create = within(dialog).getByRole("button", { name: "Create passkey" });
  await userEvent.click(create);
  await waitFor(() => expect(ceremony).toHaveBeenCalledOnce());
  await waitFor(() => expect(create).toHaveProperty("disabled", false));
  expect(screen.getByRole("dialog")).toBe(dialog);
  expect(vaultStore.getSnapshot().guest).toBe(true);
  expect(vaultStore.getSnapshot().header?.unlocks?.passkey).toBeUndefined();
  expect(kvGet(tombFileKey(vaultStore.activeTomb(), HEADER_PATH))).toBeNull();
  expect(
    screen.queryByRole("img", { name: "Scan to add vault MFA" }),
  ).toBeNull();
});

it("discards a guest ceremony at lock, at the scratch-decoy actor boundary, and on a real tomb switch", async () => {
  await settings();
  const originalDialog = await openAuthenticator();
  expect(
    within(originalDialog).getByRole("button", { name: "Create passkey" }),
  ).toBeTruthy();
  await expect(
    vaultStore.createGuest({ decoy: true, scratch: true }),
  ).rejects.toThrow(/Lock/);
  await act(async () => {
    vaultStore.lock();
    await vaultStore.createGuest({ decoy: true, scratch: true });
  });
  expect(vaultStore.activeTomb()).toBe(DECOY_SCRATCH_TOMB);
  expect(vaultStore.getSnapshot()).toMatchObject({
    status: "unlocked",
    tomb: DECOY_SCRATCH_TOMB,
    guest: true,
    decoy: true,
  });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.body.contains(originalDialog)).toBe(false);
  const nextDialog = await openAuthenticator();
  expect(nextDialog).not.toBe(originalDialog);
  act(() => vaultStore.loadActiveProjectScope());
  expect(vaultStore.activeTomb()).toBe(PERSONAL_TOMB);
  expect(vaultStore.getSnapshot().decoy).toBe(false);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.body.contains(nextDialog)).toBe(false);
});

/**
 * "Continue as guest" holds the gate for the lock's reveal, and the roads
 * beside it stay live while the admission is pending. Opening one used to
 * leave its screen mounted beside the unlocked shell.
 */
describe("a guest start holds the gate only for the reveal", () => {
  const { UnlockScreen: _stub, ...gateSlots } = slots;
  const realContinue = guestAuthSeams.continueAsGuest;
  let admit: () => void = () => {};
  let refuse: (reason: Error) => void = () => {};

  beforeEach(() => {
    vaultStore.lock();
    kvForgetAll();
    vaultStore.loadActiveProjectScope();
    const admission = new Promise<void>((resolve, reject) => {
      admit = resolve;
      refuse = reject;
    });
    guestAuthSeams.continueAsGuest = async () => {
      await admission;
      await vaultStore.createGuest();
    };
  });
  afterEach(() => {
    guestAuthSeams.continueAsGuest = realContinue;
  });

  const guestButton = () =>
    screen.getByRole("button", { name: "Try it without saving" });

  function startGuest() {
    render(
      <MemoryRouter initialEntries={["/vault"]}>
        <App
          slots={{ ...gateSlots, AppShell: () => <main>the open vault</main> }}
        />
      </MemoryRouter>,
    );
    fireEvent.click(guestButton());
  }

  it.each([null, "Choose features first", "Join a session"])(
    "leaves only the open vault when %s was opened meanwhile",
    async (road) => {
      startGuest();
      if (road) fireEvent.click(screen.getByRole("button", { name: road }));
      await act(async () => admit());
      await screen.findByText("the open vault");
      await waitFor(
        () => expect(document.querySelector(".unlock, .setup")).toBeNull(),
        { timeout: 4000 },
      );
      expect(unlockCeremonyStore.getSnapshot()).toBe(false);
    },
  );

  it("lets go of the gate and offers the way on when admission refuses", async () => {
    startGuest();
    expect(unlockCeremonyStore.getSnapshot()).toBe(true);
    await act(async () => refuse(new Error(FRESH_GUEST_SIGN_OUT_MESSAGE)));
    await screen.findByRole("button", { name: "Sign out" });
    expect(guestButton()).toHaveProperty("disabled", false);
    expect(unlockCeremonyStore.getSnapshot()).toBe(false);
  });

  it("keeps a refusal that arrives while another road covers the door", async () => {
    startGuest();
    fireEvent.click(screen.getByRole("button", { name: "Join a session" }));
    await act(async () => refuse(new Error(FRESH_GUEST_SIGN_OUT_MESSAGE)));
    expect(screen.queryByRole("button", { name: "Sign out" })).toBeNull();
    expect(listNotices().map((notice) => notice.body)).toContain(
      FRESH_GUEST_SIGN_OUT_MESSAGE,
    );
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await screen.findByRole("button", { name: "Sign out" });
  });

  it("drops a refusal that another road into the vault outran", async () => {
    startGuest();
    await act(async () => {
      await vaultStore.createGuest();
      refuse(new Error(FRESH_GUEST_SIGN_OUT_MESSAGE));
    });
    await screen.findByText("the open vault");
    expect(listNotices().map((notice) => notice.body)).not.toContain(
      FRESH_GUEST_SIGN_OUT_MESSAGE,
    );
    act(() => vaultStore.lock());
    expect(screen.queryByRole("button", { name: "Sign out" })).toBeNull();
  });

  it("gives a Host invite back when the vault opens over its ceremony", async () => {
    startGuest();
    const token = `osc_dlg_offer.${"a".repeat(40)}`;
    watchInviteArrivals();
    await act(async () => {
      window.location.hash = `#token=${token}`;
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    });
    await screen.findByLabelText("Invite link");
    expect(document.querySelector(".setup")).not.toBeNull();
    await act(async () => admit());
    await screen.findByText("the open vault");
    expect(listNotices().map((notice) => notice.title)).toContain(
      "An invite is waiting",
    );
    // The vault can lock again before the reveal has let this screen go.
    expect(document.querySelector(".unlock")).not.toBeNull();
    act(() => vaultStore.lock());
    expect(screen.getByLabelText("Invite link")).toHaveProperty("value", token);
    expect(takeCapturedInvite()).toBeNull();
  });
});
