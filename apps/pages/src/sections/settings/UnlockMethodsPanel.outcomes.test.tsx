/** @vitest-environment jsdom */
import { clearNotices, listNotices } from "@opensesame/app-core/lib/notices.js";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { UnlockMethodsPanel } from "./UnlockMethodsPanel.js";
import * as fixture from "./unlock-methods-panel.test-support.js";

const { store, row, sheet } = fixture;
afterAll(fixture.installUnlockSeams());
beforeEach(() => {
  fixture.resetUnlockSettings();
  clearNotices();
  return () => {
    cleanup();
    clearNotices();
    vi.clearAllMocks();
  };
});

async function add(method: string, reactStrictMode = false) {
  render(<UnlockMethodsPanel />, { reactStrictMode });
  await userEvent.click(row(method).getByRole("button", { name: "Add" }));
  return sheet();
}

describe("UnlockMethodsPanel outcomes", () => {
  beforeEach(() => {
    store.enrollPin.mockResolvedValue(undefined);
  });
  async function setPin() {
    const dialog = await add("PIN");
    for (const label of ["PIN", "Confirm PIN"])
      await userEvent.type(dialog.getByLabelText(label), "48291037");
    await userEvent.click(dialog.getByRole("button", { name: "Set PIN" }));
  }
  it("states, beside the keys it governs, that identity recovery never unwraps the vault (J-RECOVERY), and says nothing else under the heading", () => {
    render(<UnlockMethodsPanel />);
    const heading = screen.getByRole("heading", { name: "Unlock methods" });
    const text = heading.closest("div")?.textContent;
    expect(text).toMatch(/signing in to an account does not/i);
    expect(text).not.toMatch(/Which key opens/);
  });
  it("announces a success and draws no box: the row's mark is the state", async () => {
    await setPin();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const said = await screen.findByText(/PIN added/);
    expect(said.closest("output")?.className).toContain("visually-hidden");
    expect(document.querySelector(".note")).toBeNull();
  });
  it("reports a failed enrollment as a tray notice, not a box in the page", async () => {
    const message = "The device refused.";
    store.enrollPin.mockRejectedValueOnce(new Error(message));
    await setPin();
    const notice = () => listNotices().find((n) => n.id === "unlock-methods");
    await waitFor(() => expect(notice()?.body).toContain(message));
    expect(document.querySelector(".note")).toBeNull();
  });
});

describe("the authenticator ceremony under StrictMode", () => {
  it("shows the seed the store holds, so the first matching code turns it on", async () => {
    // StrictMode cancels the first enrollment during its effect replay.
    let pending: string | null = null;
    let begun = 0;
    const missing = "Start authenticator enrollment first.";
    store.beginTotpEnrollment.mockImplementation(async () => {
      pending = `SEED${++begun}`;
      return `otpauth://totp/vault?secret=${pending}`;
    });
    store.cancelTotpEnrollment.mockImplementation(() => {
      pending = null;
    });
    store.confirmTotpEnrollment.mockImplementation(async () => {
      if (pending === null) throw new Error(missing);
      pending = null;
    });
    store.recoveryCodes.mockResolvedValue(null);
    store.generateRecoveryCodes.mockResolvedValue(["aaaa-bbbb"]);
    const dialog = await add("Authenticator app", true);
    const qr = await dialog.findByTestId("qr");
    await waitFor(() => expect(pending).not.toBeNull());
    expect(begun).toBeGreaterThan(1);
    expect(qr.textContent).toContain(`secret=${pending}`);
    const click = (name: string) =>
      userEvent.click(dialog.getByRole("button", { name }));
    await click("I scanned it");
    await userEvent.type(dialog.getByLabelText("Six digits"), "123456");
    await click("Turn on");
    expect(await dialog.findByText("aaaa-bbbb")).toBeTruthy();
    expect(screen.queryByText(missing)).toBeNull();
  });
});

function panel(header: () => void) {
  header();
  return render(<UnlockMethodsPanel />).container;
}
const sections = [
  ["#duress-after-key", "Duress code"],
  ["#travel-after-key", "Leave items at home"],
] as const;

describe("Unlock methods in a duress decoy", () => {
  it("says nothing about being a guest", () => {
    panel(fixture.decoyHeader);
    expect(screen.queryByText(/You are a guest/)).toBeNull();
    expect(screen.queryByText(/not kept on this device/)).toBeNull();
  });
  it("still tells an ordinary guest, so the copy is not lost", () => {
    panel(fixture.guestHeader);
    expect(screen.getByText(/You are a guest/)).toBeTruthy();
  });
  it("draws no Duress or Travel section, nothing that says they are there", () => {
    const container = panel(fixture.decoyHeader);
    expect(screen.queryByText("Duress")).toBeNull();
    expect(screen.queryByText("Travel")).toBeNull();
    for (const [id] of sections) expect(container.querySelector(id)).toBeNull();
  });
});
describe("Duress and Travel for a guest with no key", () => {
  it("draws both sections, each with a key that acts", () => {
    const container = panel(fixture.guestHeader);
    for (const [id, title] of sections) {
      const section = container.querySelector(id);
      expect(section?.textContent).toContain(title);
      expect(section?.textContent).toContain("After a key.");
      expect(section?.querySelector("button")).not.toBeNull();
    }
  });
  it("opens the sheet that adds the first key from either one", () => {
    const container = panel(fixture.guestHeader);
    for (const [id] of sections) {
      const key = container.querySelector(`${id} button`);
      expect(key).not.toBeNull();
      if (key) fireEvent.click(key);
      expect(screen.getByRole("dialog")).toBeTruthy();
      const [close] = sheet().getAllByRole("button", { name: "Close" });
      if (close) fireEvent.click(close);
      expect(screen.queryByRole("dialog")).toBeNull();
    }
  });
});
