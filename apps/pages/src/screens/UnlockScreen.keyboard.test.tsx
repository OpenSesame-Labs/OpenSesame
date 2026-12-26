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
  recoveryProtectorHeader,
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
      header: recoveryProtectorHeader,
      lockedOutUntil: null,
      failedAttempts: 0,
      durable: true,
      awaitingSecondStep: false,
    };
    v.methods = ["passkey"];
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
    fireEvent.click(screen.getByRole("tab", { name: "Recovery key" }));
    expect(document.activeElement).toBe(screen.getByLabelText("Recovery key"));
  });

  it("lands on the code mid-MFA", () => {
    v.state.awaitingSecondStep = true;
    render(<UnlockScreen />);
    expect(document.activeElement).toBe(
      screen.getByLabelText("Authenticator code"),
    );
  });

  it("does not offer a PIN when this host cannot run a passkey", () => {
    // A first-run device has no header yet and nothing enrolled; the shared
    // beforeEach's returning-vault state does not describe this case.
    v.state.status = "empty";
    v.state.header = null;
    v.methods = ["password"];
    v.preferred = "password";
    setupHolder.current = ANSWERED;
    v.host = { ok: false, reason: "no passkeys here", fixUrl: null };
    render(<UnlockScreen />);
    expect(
      screen.queryByRole("button", { name: "Use a passkey instead" }),
    ).toBeNull();
    expect(screen.queryByRole("tab", { name: "PIN" })).toBeNull();
    expect(screen.queryByLabelText("Device PIN")).toBeNull();
    expect(screen.queryByLabelText("Confirm PIN")).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Create vault with PIN" }),
    ).toBeNull();
  });

  it("lands on Create my vault when the create page opens", () => {
    // Passkey has nothing to type, so the button is the first answer.
    v.state.status = "empty";
    setupHolder.current = ANSWERED;
    render(<UnlockScreen />);
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Create my vault" }),
    );
  });

  it("lands on the method tabs when this host cannot do passkeys", () => {
    v.host = { ok: false, reason: "not on a DNS hostname", fixUrl: null };
    render(<UnlockScreen />);
    expect(document.activeElement).toBe(
      screen.getByRole("tab", { name: "Passkey" }),
    );
  });

  it("hands the caret back to the field when unlock is refused", async () => {
    v.store.unlockWithProtector.mockRejectedValue(new Error("wrong"));
    render(<UnlockScreen />);
    fireEvent.click(screen.getByRole("tab", { name: "Recovery key" }));
    const field = screen.getByLabelText("Recovery key");
    fireEvent.change(field, { target: { value: "abcd-efgh" } });
    fireEvent.click(submitButton());
    await waitFor(() =>
      expect(listNotices().some((n) => n.kind === "status")).toBe(true),
    );
    expect(document.activeElement).toBe(field);
  });
});
