/** @vitest-environment jsdom */
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { UnlockMethodsPanel } from "./UnlockMethodsPanel.js";
import {
  checkWebauthnHost,
  installUnlockSeams,
  passkeyOnlyHeader,
  passwordOnlyHeader,
  pinAndPasswordHeader,
  row,
  sheet,
  store,
  vault,
} from "./unlock-methods-panel.test-support.js";

const restoreSeams = installUnlockSeams();
afterAll(restoreSeams);

const GOOD = "copper lantern meadow";

/**
 * A new vault is locked with a password (ADR 0232), so Settings can change it,
 * add one to a vault that has none, and drop it once another key is in place.
 */
describe("UnlockMethodsPanel — the master password", () => {
  beforeEach(() => {
    passwordOnlyHeader();
    checkWebauthnHost.mockReturnValue({
      ok: true,
      hostname: "localhost",
      reason: "",
      fixUrl: null,
    });
    for (const fn of Object.values(store)) fn.mockReset();
    store.enrollPin.mockResolvedValue(undefined);
    store.enrollPassword.mockResolvedValue(undefined);
    store.removePassword.mockResolvedValue(undefined);
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("adds a password to a vault that has none, typed twice", async () => {
    passkeyOnlyHeader();
    render(<UnlockMethodsPanel />);
    await userEvent.click(row("Password").getByRole("button", { name: "Add" }));
    const dialog = sheet();
    await userEvent.type(dialog.getByLabelText("Password"), GOOD);
    await userEvent.type(dialog.getByLabelText("Type it again"), GOOD);
    await userEvent.click(dialog.getByRole("button", { name: "Set password" }));
    await waitFor(() =>
      expect(store.enrollPassword).toHaveBeenCalledExactlyOnceWith(GOOD),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("changes the password without the old one, and says why a short one waits", async () => {
    render(<UnlockMethodsPanel />);
    await userEvent.click(
      row("Password").getByRole("button", { name: "Change" }),
    );
    const dialog = sheet();
    const field = dialog.getByLabelText("New password");
    const change = dialog.getByRole("button", { name: "Change password" });
    await userEvent.type(field, "sunny");
    expect(change).toHaveProperty("disabled", true);
    expect(dialog.getByText(/at least 12 characters/)).toBeTruthy();
    await userEvent.clear(field);
    await userEvent.type(field, GOOD);
    await userEvent.type(dialog.getByLabelText("Type it again"), GOOD);
    await userEvent.click(change);
    await waitFor(() =>
      expect(store.enrollPassword).toHaveBeenCalledExactlyOnceWith(GOOD),
    );
  });

  async function openRemoval() {
    await userEvent.click(
      row("Password").getByRole("button", { name: "Change" }),
    );
    const dialog = sheet();
    await userEvent.click(
      dialog.getByRole("button", { name: "Remove this password" }),
    );
    return dialog;
  }

  it("refuses to remove the last key", async () => {
    render(<UnlockMethodsPanel />);
    const dialog = await openRemoval();
    expect(
      dialog.getByRole("button", { name: "Remove password" }),
    ).toHaveProperty("disabled", true);
    expect(dialog.getByText(/only key/)).toBeTruthy();
    expect(dialog.getByRole("button", { name: "Add a passkey" })).toBeTruthy();
    expect(dialog.getByRole("button", { name: "Add a PIN" })).toBeTruthy();
  });

  it("removes the password once another key exists", async () => {
    pinAndPasswordHeader();
    render(<UnlockMethodsPanel />);
    const dialog = await openRemoval();
    await userEvent.click(
      dialog.getByRole("button", { name: "Remove password" }),
    );
    await waitFor(() => expect(store.removePassword).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("says a saved reminder shows at unlock on the row that holds the password", () => {
    vault.current = {
      header: { wrap: {}, kdf: {}, unlocks: {}, hint: "my usual place" },
    };
    render(<UnlockMethodsPanel />);
    expect(
      row("Password").getByText("The reminder you saved shows at unlock."),
    ).toBeTruthy();
  });
});
