import { clearNotices, listNotices } from "@opensesame/app-core/lib/notices.js";
/** @vitest-environment jsdom */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { UnlockScreen } from "./UnlockScreen.js";
import { noButton } from "./unlock-guest.test-support.js";
import {
  ANSWERED,
  goLocalOnly,
  resetUnlockHarness,
  setupHolder,
  submitButton,
  v,
} from "./unlock-screen-harness.js";

const initial = { ...v.state };
const hasStatus = () =>
  listNotices().some((notice) => notice.kind === "status");

beforeEach(() => {
  resetUnlockHarness();
  v.state = { ...initial };
  v.methods = ["passkey", "pin", "password"];
  v.preferred = "passkey";
  v.host = { ok: true };
  for (const fn of Object.values(v.store)) fn.mockReset();
});

afterEach(() => {
  cleanup();
  clearNotices();
});

function openDeviceChooser() {
  v.state.status = "empty";
  setupHolder.current = ANSWERED;
  render(<UnlockScreen />);
  goLocalOnly();
}

describe("UnlockScreen — where the keyboard lands", () => {
  it("lands on the go control for passkey, then follows the method tabs", () => {
    // A returning vault opens on passkey, which has no field: Enter on the go
    // control starts the ceremony. Choosing a typed method moves the caret
    // into its field — no click in the field first.
    render(<UnlockScreen />);
    expect(document.activeElement).toBe(submitButton());
    for (const name of ["Password", "PIN"]) {
      fireEvent.click(screen.getByRole("tab", { name }));
      expect(document.activeElement).toBe(screen.getByLabelText(name));
    }
  });

  it("lands on the code mid-MFA", () => {
    v.state.awaitingSecondStep = true;
    render(<UnlockScreen />);
    expect(document.activeElement).toBe(
      screen.getByLabelText("Authenticator code"),
    );
  });

  it("offers no typed fallback on a host without passkeys", () => {
    v.host = { ok: false, reason: "no passkeys here", fixUrl: null };
    openDeviceChooser();
    expect(screen.queryByLabelText("Device PIN")).toBeNull();
    expect(
      screen.getByRole("button", { name: "Back to vault creation" }),
    ).toBeTruthy();
  });

  it("lands on the seal button when the seal form opens on passkey", () => {
    // Passkey has nothing to type, so the button is the first answer.
    openDeviceChooser();
    expect(document.activeElement).toBe(submitButton());
  });

  it("lands on the method tabs when this host cannot do passkeys", () => {
    v.host = { ok: false, reason: "not on a DNS hostname", fixUrl: null };
    render(<UnlockScreen />);
    expect(document.activeElement).toBe(
      screen.getByRole("tab", { name: "Passkey" }),
    );
  });

  it("hands the caret back to the field when unlock is refused", async () => {
    v.store.unlock.mockRejectedValue(new Error("wrong"));
    render(<UnlockScreen />);
    fireEvent.click(screen.getByRole("tab", { name: "Password" }));
    const field = screen.getByLabelText("Password");
    fireEvent.change(field, { target: { value: "nope" } });
    fireEvent.click(submitButton());
    await waitFor(() => expect(hasStatus()).toBe(true));
    expect(document.activeElement).toBe(field);
  });
});

describe("UnlockScreen — guidance is drawn in the page, not trayed", () => {
  it("says so in the page when a vault has an authenticator code but no key", () => {
    setupHolder.current = ANSWERED;
    v.state.header = { unlocks: { totp: {} } };
    v.methods = [];
    v.preferred = "password";
    render(<UnlockScreen />);
    const note = screen.getByText(/nothing here can open it/);
    expect(note.className).toBe("door__note");
    expect(hasStatus()).toBe(false);
    expect(screen.queryByRole("tab", { name: "Password" })).toBeNull();
    noButton(/^Unlock/);
    // The roads that still work stay: the guest tomb, and deleting to seal again.
    expect(
      screen.getByRole("button", { name: "Skip to the guest vault" }),
    ).toBeTruthy();
    noButton("Continue as guest");
    expect(
      screen.getByRole("button", { name: "Forgotten how to unlock?" }),
    ).toBeTruthy();
  });
});
