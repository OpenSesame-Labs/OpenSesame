/** @vitest-environment jsdom */
import { listNotices } from "@opensesame/app-core/lib/notices.js";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { inTray } from "../components/tray.test-support.js";
import { UnlockScreen } from "./UnlockScreen.js";
import {
  ANSWERED,
  goLocalOnly,
  resetUnlockHarness,
  setupHolder,
  submitButton,
  v,
} from "./unlock-screen-harness.js";

const statusNotices = () => listNotices().filter((n) => n.kind === "status");

beforeEach(resetUnlockHarness);
afterEach(cleanup);

describe("UnlockScreen — guidance is drawn in the page, not trayed", () => {
  /** A first run that reached the seal, setup answered. */
  function firstRunSeal() {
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
    v.host = { ok: true };
    render(<UnlockScreen />);
    goLocalOnly();
  }

  it("binds the first-vault guide to the passkey seal, and offers no other road", () => {
    firstRunSeal();
    // A new vault is sealed with a passkey only (ADR 0180): the guide has
    // the tab, the kind of authenticator, and the seal action to point at.
    const passkeyTab = screen.getByRole("tab", { name: "Passkey" });
    expect(passkeyTab.getAttribute("data-guide-targets")).toContain(
      "unlock.passkey",
    );
    expect(
      passkeyTab.closest('[data-guide-targets~="unlock.methods"]'),
    ).not.toBeNull();
    expect(submitButton().getAttribute("data-guide-targets")).toContain(
      "unlock.seal",
    );
    expect(
      document.querySelector('[data-guide-targets~="unlock.seal-actions"]'),
    ).not.toBeNull();
    for (const gone of ["PIN", "Password"]) {
      expect(screen.queryByRole("tab", { name: gone })).toBeNull();
    }
    expect(screen.queryByLabelText("Device PIN")).toBeNull();
    expect(screen.queryByLabelText("Password")).toBeNull();
  });

  it("says why a blocked first run is blocked in the page, and sends nothing to the tray", () => {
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
    // The host check has a road; the note still says the seal is passkey-only.
    v.host = { ok: false, reason: "Passkeys need a secure context." };
    render(<UnlockScreen />);
    const note = screen.getByText(/A new vault is protected by a passkey only/);
    expect(note.closest("output")?.className).toBe("note note--warn");
    expect(note.textContent).toMatch(
      /no password or PIN can create it instead/,
    );
    expect(screen.getByText(/Passkeys need a secure context/)).toBeTruthy();
    expect(submitButton().disabled).toBe(true);
    expect(submitButton().getAttribute("aria-describedby")).toBe(
      "unlock:seal-blocked",
    );
    expect(inTray("A new vault is protected by a passkey only")).toBe(false);
    expect(statusNotices()).toEqual([]);
    // No control pretends a password or PIN could make the vault.
    expect(screen.queryByLabelText("Password")).toBeNull();
    expect(screen.queryByLabelText("Device PIN")).toBeNull();
    fireEvent.click(submitButton());
    expect(v.store.createWithPasskey).not.toHaveBeenCalled();
    expect(v.store.createWithPin).not.toHaveBeenCalled();
  });

  it("says so in the page when a vault has an authenticator code but no key", () => {
    setupHolder.current = ANSWERED;
    v.state = {
      ...v.state,
      status: "locked",
      header: { unlocks: { totp: {} } },
    };
    v.methods = [];
    render(<UnlockScreen />);
    const note = screen.getByText(/nothing here can open it/);
    expect(note.className).toBe("door__note");
    expect(statusNotices()).toEqual([]);
    expect(screen.queryByRole("tab", { name: "Password" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Unlock/ })).toBeNull();
    // The roads that still work stay: the guest tomb, and deleting to seal again.
    expect(
      screen.getByRole("button", { name: "Skip to the guest vault" }),
    ).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Continue as guest" }),
    ).toBeNull();
    expect(
      screen.getByRole("button", { name: "Forgotten how to unlock?" }),
    ).toBeTruthy();
  });
});
