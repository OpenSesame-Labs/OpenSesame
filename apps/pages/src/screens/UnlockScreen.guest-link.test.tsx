/** @vitest-environment jsdom */
/** Guest access, /guest focus and enrolled guest challenges (ADRs 0135, 0140 and 0091). */
import {
  noteGuestArrival,
  peekGuestArrival,
  resetAliasArrivalForTests,
} from "@opensesame/app-core/lib/ceremony-aliases.js";
import { setGuestsAllowed } from "@opensesame/app-core/lib/guest-access.js";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UnlockScreen } from "./UnlockScreen.js";
import { SignInPanel } from "./unlock/SignInPanel.js";
import { noButton } from "./unlock-guest.test-support.js";
import {
  resetUnlockHarness,
  resumeGuestSession,
  submitButton,
  v,
} from "./unlock-screen-harness.js";

const skip = "Try it without saving";
const guest = "Skip to the guest vault";
const initial = { ...v.state };

beforeEach(() => {
  resetUnlockHarness();
  for (const fn of Object.values(v.store)) fn.mockReset();
  v.state = {
    ...initial,
    tomb: "personal",
    header: { unlocks: { password: {} } },
  };
  v.methods = ["password"];
  v.preferred = "password";
});
afterEach(async () => {
  cleanup();
  resetAliasArrivalForTests();
  await setGuestsAllowed(true);
});

describe("Allow guests", () => {
  it("offers the unlock footer's guest road by default", () => {
    render(<UnlockScreen />);
    expect(screen.getByRole("button", { name: guest })).toBeTruthy();
  });

  it("withdraws it when the operator turns guests off, and restores it", async () => {
    await setGuestsAllowed(false);
    render(<UnlockScreen />);
    noButton(guest);
    await act(() => setGuestsAllowed(true));
    expect(screen.getByRole("button", { name: guest })).toBeTruthy();
  });

  it("withdraws both sign-in placements and the first-run Skip", async () => {
    await setGuestsAllowed(false);
    render(
      <SignInPanel
        placement="primary"
        providers={[]}
        onUseLocalOnly={vi.fn()}
      />,
    );
    noButton(/Continue as guest/);
    noButton(skip);
    cleanup();
    render(<SignInPanel placement="secondary" providers={[]} />);
    noButton(/Continue as guest/);
  });
});

describe("/guest lands on the guest road", () => {
  for (const { title, firstRun, name } of [
    {
      title:
        "takes the keyboard to the unlock form's guest road beside a sealed vault",
      firstRun: false,
      name: guest,
    },
    {
      title: "takes the keyboard to the front door's Skip, its one guest road",
      firstRun: true,
      name: skip,
    },
  ]) {
    it(title, async () => {
      if (firstRun) v.state = { ...initial, status: "empty" };
      noteGuestArrival();
      render(<UnlockScreen />);
      const road = screen.getByRole("button", { name });
      await waitFor(() => expect(document.activeElement).toBe(road));
      expect(v.store.create).not.toHaveBeenCalled();
      expect(peekGuestArrival()).toBe(false);
    });
  }

  it("leaves the screen's own landing alone without a /guest arrival", async () => {
    render(<UnlockScreen />);
    await new Promise((done) => requestAnimationFrame(() => done(null)));
    expect(document.activeElement).not.toBe(
      screen.getByRole("button", { name: guest }),
    );
  });

  it("opens the ordinary screen when the operator turned guests off", async () => {
    await setGuestsAllowed(false);
    noteGuestArrival();
    render(<UnlockScreen />);
    noButton(guest);
    // The arrival is spent, so it cannot surface later on some other screen.
    await waitFor(() => expect(peekGuestArrival()).toBe(false));
    expect(document.activeElement?.textContent ?? "").not.toMatch(/guest/i);
  });
});

describe("UnlockScreen — the guest tomb's own gate", () => {
  beforeEach(() => {
    v.state = {
      ...initial,
      tomb: "guest",
      header: { unlocks: { pin: {}, totp: {} } },
    };
    v.methods = ["pin"];
    v.preferred = "pin";
    v.store.unlockWithPin.mockResolvedValue(undefined);
  });

  it("opens with the gate it enrolled, guest still on offer", async () => {
    render(<UnlockScreen />);
    expect(screen.getByRole("tab", { name: "PIN" })).toBeTruthy();
    expect(screen.queryByRole("tab", { name: "Password" })).toBeNull();
    expect(screen.queryByRole("tab", { name: "Passkey" })).toBeNull();
    expect(screen.getByText("1 · Key")).toBeTruthy();
    expect(screen.getByText("2 · Authenticator code")).toBeTruthy();
    expect(screen.getByLabelText("PIN")).toBeTruthy();
    expect(screen.getByRole("button", { name: guest })).toBeTruthy();

    // The key it enrolled is the road in — not a guest resume that would walk
    // straight past the gate the guest asked for.
    fireEvent.change(screen.getByLabelText("PIN"), {
      target: { value: "246810" },
    });
    fireEvent.click(submitButton());
    await waitFor(() =>
      expect(v.store.unlockWithPin).toHaveBeenCalledWith("246810"),
    );
    expect(resumeGuestSession).not.toHaveBeenCalled();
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
