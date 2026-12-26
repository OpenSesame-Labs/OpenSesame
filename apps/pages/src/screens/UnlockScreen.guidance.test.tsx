/** @vitest-environment jsdom */
import { listNotices } from "@opensesame/app-core/lib/notices.js";
import { cleanup, render, screen } from "@testing-library/react";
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
  it("binds the first-vault guide to the passkey seal a person can use", async () => {
    setupHolder.current = ANSWERED;
    v.state = {
      status: "empty",
      header: null,
      lockedOutUntil: null,
      failedAttempts: 0,
      durable: true,
      awaitingSecondStep: false,
    };
    v.host = { ok: true };
    render(<UnlockScreen />);
    await goLocalOnly();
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
      submitButton().closest('[data-guide-targets~="unlock.seal-actions"]'),
    ).not.toBeNull();
  });

  it("names the passkey host problem live on the seal, not in the tray", async () => {
    setupHolder.current = ANSWERED;
    v.state = {
      status: "empty",
      header: null,
      lockedOutUntil: null,
      failedAttempts: 0,
      durable: true,
      awaitingSecondStep: false,
    };
    v.host = {
      ok: false,
      reason: "This browser has no passkey platform authenticator.",
      fixUrl: null,
    };
    render(<UnlockScreen />);
    await goLocalOnly();
    const note = screen.getByText(/no passkey platform authenticator/);
    expect(note.closest("output")?.className).toBe("note note--warn");
    // The reason stays beside the seal it is about: never trayed.
    expect(inTray("passkey platform authenticator")).toBe(false);
    expect(statusNotices()).toEqual([]);
    // The seal cannot run, so it says why instead of pretending to be ready.
    expect(submitButton().disabled).toBe(true);
    expect(screen.queryByLabelText("Device PIN")).toBeNull();
  });

  it("reports the seal's readiness only from the passkey gate", async () => {
    setupHolder.current = ANSWERED;
    v.state = {
      status: "empty",
      header: null,
      lockedOutUntil: null,
      failedAttempts: 0,
      durable: true,
      awaitingSecondStep: false,
    };
    v.host = { ok: true };
    render(<UnlockScreen />);
    await goLocalOnly();
    // A passkey seal has nothing to type: the button is the whole answer,
    // ready exactly when the host and the authenticator are.
    const seal = submitButton();
    expect(seal.disabled).toBe(false);
    expect(screen.queryByLabelText("Password")).toBeNull();
    expect(screen.queryByLabelText("Device PIN")).toBeNull();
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
