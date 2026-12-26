/** @vitest-environment jsdom */
import { cleanup, render, screen } from "@testing-library/react";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { UnlockMethodsPanel } from "./UnlockMethodsPanel.js";
import {
  checkWebauthnHost,
  installUnlockSeams,
  passkeyOnlyHeader,
  passwordOnlyHeader,
  row,
  store,
} from "./unlock-methods-panel.test-support.js";

const restoreSeams = installUnlockSeams();
afterAll(restoreSeams);

/**
 * A password does not seal or open a vault, so Settings offers no row that
 * enrolls one. A passkey stays. A PIN does not open the header.
 */
describe("UnlockMethodsPanel — no password wrap", () => {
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
    store.enrollPasskey.mockResolvedValue(undefined);
  });

  afterEach(() => {
    cleanup();
  });

  it("does not offer a password that seals the vault", () => {
    render(<UnlockMethodsPanel />);
    expect(screen.queryByText("Password", { selector: ".sw__name" })).toBeNull();
    expect(store.enrollPassword).not.toHaveBeenCalled();
  });

  it("offers a passkey and no PIN on a password-wrapped vault", () => {
    render(<UnlockMethodsPanel />);
    expect(row("Passkey").getByRole("button", { name: "Add" })).toBeTruthy();
    expect(screen.queryByText("PIN", { selector: ".sw__name" })).toBeNull();
  });

  it("does not offer a PIN beside an enrolled passkey", () => {
    passkeyOnlyHeader();
    render(<UnlockMethodsPanel />);
    expect(row("Passkey").getByRole("button", { name: "Remove" })).toBeTruthy();
    expect(screen.queryByText("PIN", { selector: ".sw__name" })).toBeNull();
    expect(screen.queryByText("Password", { selector: ".sw__name" })).toBeNull();
  });
});
