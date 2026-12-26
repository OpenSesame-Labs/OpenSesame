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
import {
  ANSWERED,
  goLocalOnly,
  resetUnlockHarness,
  setupHolder,
  submitButton,
  v,
} from "./unlock-screen-harness.js";

// Where the keyboard lands on the unlock screen: split from
// UnlockScreen.test.tsx to keep that file inside the module budget.

beforeEach(resetUnlockHarness);

describe("UnlockScreen — where the keyboard lands", () => {
  beforeEach(() => {
    v.state = {
      status: "locked",
      header: null,
      lockedOutUntil: null,
      failedAttempts: 0,
      durable: true,
      awaitingSecondStep: false,
    };
    v.methods = ["passkey", "pin", "password"];
    v.preferred = "passkey";
    v.host = { ok: true };
    for (const fn of Object.values(v.store)) fn.mockReset();
  });

  afterEach(() => {
    cleanup();
    clearNotices();
  });

  it("lands on the go control for passkey, then follows the method tabs", () => {
    // A returning vault opens on passkey, which has no field: Enter on the go
    // control starts the ceremony. Choosing a typed method moves the caret
    // into its field — no click in the field first.
    render(<UnlockScreen />);
    expect(document.activeElement).toBe(submitButton());
    fireEvent.click(screen.getByRole("tab", { name: "Password" }));
    expect(document.activeElement).toBe(screen.getByLabelText("Password"));
    fireEvent.click(screen.getByRole("tab", { name: "PIN" }));
    expect(document.activeElement).toBe(screen.getByLabelText("PIN"));
  });

  it("lands on the code mid-MFA", () => {
    v.state.awaitingSecondStep = true;
    render(<UnlockScreen />);
    expect(document.activeElement).toBe(
      screen.getByLabelText("Authenticator code"),
    );
  });

  it("lands on the reason when a first run has no passkey road", () => {
    // No PIN or password stands in (ADR 0180). With nothing to type and the
    // action disabled, the sentence that says why is where the keyboard goes.
    v.state.status = "empty";
    setupHolder.current = ANSWERED;
    v.host = { ok: false, reason: "no passkeys here", fixUrl: null };
    render(<UnlockScreen />);
    goLocalOnly();
    expect(document.activeElement).toBe(
      document.getElementById("unlock:seal-blocked"),
    );
    expect(submitButton().disabled).toBe(true);
    expect(screen.queryByLabelText("Device PIN")).toBeNull();
  });

  it("lands on the seal button when the seal form opens on passkey", () => {
    // Passkey has nothing to type, so the button is the first answer.
    v.state.status = "empty";
    setupHolder.current = ANSWERED;
    render(<UnlockScreen />);
    goLocalOnly();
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
    await waitFor(() =>
      expect(listNotices().some((n) => n.kind === "status")).toBe(true),
    );
    expect(document.activeElement).toBe(field);
  });
});
