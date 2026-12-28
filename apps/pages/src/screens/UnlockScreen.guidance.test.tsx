/** @vitest-environment jsdom */
import { listNotices } from "@opensesame/app-core/lib/notices.js";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { UnlockScreen } from "./UnlockScreen.js";
import {
  ANSWERED,
  resetUnlockHarness,
  setupHolder,
  v,
} from "./unlock-screen-harness.js";

const statusNotices = () => listNotices().filter((n) => n.kind === "status");

beforeEach(resetUnlockHarness);
afterEach(cleanup);

describe("UnlockScreen — guidance is drawn in the page, not trayed", () => {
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
