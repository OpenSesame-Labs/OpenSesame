/** @vitest-environment jsdom */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createVaultDependencies } from "./door/CreateVaultForm.js";
import { makeVaultDependencies } from "./setup/apply-configuration.js";
import { UnlockScreen } from "./UnlockScreen.js";
import {
  ANSWERED,
  installPasskeyCreateStub,
  resetUnlockHarness,
  setupHolder,
  v,
} from "./unlock-screen-harness.js";

const originalCreateDeps = { ...createVaultDependencies };
const originalMaking = { ...makeVaultDependencies };

beforeEach(resetUnlockHarness);

/**
 * Sealing a new vault names where its passkey lives, on the create page.
 * A separate device-key road is not offered.
 */
describe("UnlockScreen — first run, which authenticator", () => {
  beforeEach(() => {
    setupHolder.current = ANSWERED;
    v.state = {
      status: "empty",
      header: null,
      lockedOutUntil: null,
      failedAttempts: 0,
      durable: true,
      awaitingSecondStep: false,
    };
    v.methods = ["password"];
    v.preferred = "password";
    v.host = { ok: true };
    installPasskeyCreateStub();
    for (const fn of Object.values(v.store)) fn.mockReset();
    v.store.createWithPasskey.mockResolvedValue(undefined);
    v.store.createWithPin.mockResolvedValue(undefined);
    // The create door seals through its own dependency, not the vault-store
    // seam; point it at the suite's spy and keep feature application inert.
    Object.assign(createVaultDependencies, {
      createWithPasskey: v.store.createWithPasskey,
    });
    Object.assign(makeVaultDependencies, {
      loadSetup: () => null,
      applyDefaults: async () => "applied",
      completeSetup: async () => {},
      offerRecoveryKey: () => {},
    });
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    Object.assign(createVaultDependencies, originalCreateDeps);
    Object.assign(makeVaultDependencies, originalMaking);
  });

  it("offers this device and a security key on the create page", () => {
    render(<UnlockScreen />);
    expect(
      screen.queryByRole("button", { name: "Use a passkey instead" }),
    ).toBeNull();
    const kinds = screen.getByRole("tablist", { name: "Passkey on" });
    expect(kinds.querySelector("[aria-selected=true]")?.textContent).toBe(
      "This device",
    );
    expect(screen.getByRole("tab", { name: "Security key" })).toBeTruthy();
    expect(screen.queryByRole("tab", { name: "PIN" })).toBeNull();
    expect(screen.queryByLabelText("Device PIN")).toBeNull();
    expect(v.store.createWithPin).not.toHaveBeenCalled();
  });

  it("seals with this device's passkey unless a security key is picked", async () => {
    render(<UnlockScreen />);
    fireEvent.click(screen.getByRole("button", { name: "Create my vault" }));
    await waitFor(() =>
      expect(v.store.createWithPasskey).toHaveBeenCalledTimes(1),
    );
    expect(v.store.createWithPasskey).toHaveBeenCalledWith(
      expect.any(AbortSignal),
      { attachment: "platform" },
      expect.objectContaining({ pending: expect.any(Promise) }),
    );
  });

  it("seals with a security key when that tab is picked", async () => {
    render(<UnlockScreen />);
    fireEvent.click(screen.getByRole("tab", { name: "Security key" }));
    fireEvent.click(screen.getByRole("button", { name: "Create my vault" }));
    await waitFor(() =>
      expect(v.store.createWithPasskey).toHaveBeenCalledTimes(1),
    );
    expect(v.store.createWithPasskey).toHaveBeenCalledWith(
      expect.any(AbortSignal),
      { attachment: "cross-platform" },
      expect.objectContaining({ pending: expect.any(Promise) }),
    );
  });

  it("draws no PIN when this host cannot run a passkey", () => {
    v.host = {
      ok: false,
      reason: "Passkeys need a DNS hostname.",
      fixUrl: "http://localhost:5180/",
    };
    render(<UnlockScreen />);
    expect(
      screen.queryByRole("button", { name: "Use a passkey instead" }),
    ).toBeNull();
    expect(screen.getByText(/Passkeys need a DNS hostname/)).toBeTruthy();
    expect(screen.queryByRole("tab", { name: "PIN" })).toBeNull();
    expect(screen.queryByLabelText("Device PIN")).toBeNull();
    expect(screen.queryByRole("tablist", { name: "Passkey on" })).toBeNull();
  });

  it("draws no passkey tabs when the browser reports no PRF", async () => {
    vi.stubGlobal(
      "PublicKeyCredential",
      Object.assign(function PublicKeyCredential() {}, {
        getClientCapabilities: async () => ({ "extension:prf": false }),
      }),
    );
    render(<UnlockScreen />);
    await waitFor(() =>
      expect(screen.queryByRole("tablist", { name: "Passkey on" })).toBeNull(),
    );
    expect(screen.queryByRole("tab", { name: "PIN" })).toBeNull();
    expect(screen.queryByLabelText("Device PIN")).toBeNull();
  });

  it("draws no passkey tabs when WebAuthn is absent", async () => {
    vi.stubGlobal("PublicKeyCredential", undefined);
    render(<UnlockScreen />);
    await waitFor(() =>
      expect(screen.queryByRole("tablist", { name: "Passkey on" })).toBeNull(),
    );
    expect(screen.queryByRole("tab", { name: "PIN" })).toBeNull();
    expect(screen.queryByLabelText("Device PIN")).toBeNull();
  });
});
