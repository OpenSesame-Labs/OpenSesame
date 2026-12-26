/** @vitest-environment jsdom */
/**
 * The guest tomb's unlock screen (ADR 0091): a password or PIN wrap does not
 * open the header. A guest vault sealed that way is replaced with a passkey.
 * A guest tomb with no key still opens by guest entry.
 */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { UnlockScreen } from "./UnlockScreen.js";
import {
  installPasskeyCreateStub,
  resetUnlockHarness,
  resumeGuestSession,
  submitButton,
  v,
} from "./unlock-screen-harness.js";

beforeEach(resetUnlockHarness);
afterEach(cleanup);

describe("UnlockScreen — the guest tomb's own gate", () => {
  beforeEach(() => {
    v.state = {
      status: "locked",
      tomb: "guest",
      header: { unlocks: { pin: {}, totp: {} } },
      lockedOutUntil: null,
      failedAttempts: 0,
      durable: true,
      awaitingSecondStep: false,
    };
    v.methods = ["pin"];
    v.preferred = "pin";
    v.host = { ok: true };
    for (const fn of Object.values(v.store)) fn.mockReset();
    v.store.unlockWithPin.mockResolvedValue(undefined);
  });

  it("replaces a PIN-sealed guest vault with a passkey", async () => {
    installPasskeyCreateStub();
    v.store.recreateWithPasskey.mockResolvedValue(undefined);
    render(<UnlockScreen />);
    expect(screen.queryByRole("tab", { name: "PIN" })).toBeNull();
    expect(screen.queryByRole("tab", { name: "Password" })).toBeNull();
    expect(screen.queryByLabelText("PIN")).toBeNull();
    expect(
      screen.getByText(/Replacing it destroys this vault on this device/),
    ).toBeTruthy();
    const go = submitButton();
    expect(go.disabled).toBe(true);
    expect(v.store.recreateWithPasskey).not.toHaveBeenCalled();
    expect(v.store.unlockWithPin).not.toHaveBeenCalled();
    expect(resumeGuestSession).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getByRole("button", { name: "Replace vault with passkey" }),
    );
    expect(go.disabled).toBe(false);
    fireEvent.click(go);
    await waitFor(() =>
      expect(v.store.recreateWithPasskey).toHaveBeenCalledTimes(1),
    );
    expect(v.store.unlockWithPin).not.toHaveBeenCalled();
    expect(resumeGuestSession).not.toHaveBeenCalled();
    expect(v.store.createWithPasskey).not.toHaveBeenCalled();
  });

  it("still takes the guest road when there is no key at all", async () => {
    v.state = { ...v.state, header: null };
    v.methods = [];
    render(<UnlockScreen />);
    expect(screen.queryByRole("tab", { name: "PIN" })).toBeNull();
    expect(screen.queryByLabelText("PIN")).toBeNull();
    // No field for a method this vault never enrolled either: the fallback
    // method resolves to "password", and a Password field with no password wrap
    // could only fail.
    expect(screen.queryByLabelText("Password")).toBeNull();
    fireEvent.click(submitButton());
    await waitFor(() => expect(resumeGuestSession).toHaveBeenCalledTimes(1));
    expect(v.store.unlockWithPin).not.toHaveBeenCalled();
  });
});
