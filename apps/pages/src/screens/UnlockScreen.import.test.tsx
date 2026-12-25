/** @vitest-environment jsdom */
import {
  discardPendingImport,
  holdPendingImport,
  peekPendingImport,
} from "@opensesame/app-core/lib/vault/pending-import.js";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { UnlockScreen } from "./UnlockScreen.js";
import {
  ANSWERED,
  goLocalOnly,
  resetUnlockHarness,
  setupHolder,
  v,
} from "./unlock-screen-harness.js";

// A vault that begins from a file (ADR 0188): a backup or a .env chosen where
// a device has no vault yet is held, unread, while the vault is sealed.

beforeEach(() => {
  resetUnlockHarness();
  v.state = {
    status: "empty",
    header: null,
    lockedOutUntil: null,
    failedAttempts: 0,
    durable: true,
    awaitingSecondStep: false,
  };
});

afterEach(() => {
  cleanup();
  discardPendingImport();
});

const env = () => new File(["API_KEY=sk-123\n"], "app.env");

function choose(file: File): void {
  fireEvent.change(screen.getByLabelText("Choose a file to import"), {
    target: { files: [file] },
  });
}

describe("starting a vault from a file at the front door", () => {
  it("offers it as a link beside the other ways to start", () => {
    render(<UnlockScreen />);
    expect(
      screen.getByRole("button", { name: "Import passwords", exact: true }),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Join a session" })).toBeTruthy();
    expect(
      screen.getByRole("button", {
        name: "Try it without saving",
      }),
    ).toBeTruthy();
  });

  it("offers the file picker the Import key offers, and nothing is read", () => {
    render(<UnlockScreen />);
    const input = screen.getByLabelText<HTMLInputElement>(
      "Choose a file to import",
    );
    expect(input.accept).toContain(".env");
    expect(input.accept).toContain(".json");
    expect(peekPendingImport()).toBeNull();
  });

  it("holds the chosen file while the vault it is for is made", () => {
    render(<UnlockScreen />);
    const file = env();
    choose(file);

    expect(peekPendingImport()).toBe(file);
    // The door stays until setup is answered. The passkey seal is that step.
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      "open-sesame",
    );
    expect(screen.getByText("app.env")).toBeTruthy();
    // Sealing is a local act: nothing here asks who the person is.
    expect(
      screen.queryByRole("button", { name: "Continue with Google" }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Sign in instead" }),
    ).toBeNull();
  });

  it("gives the door back when the file is removed", () => {
    render(<UnlockScreen />);
    choose(env());
    fireEvent.click(screen.getByRole("button", { name: "Remove file" }));

    expect(peekPendingImport()).toBeNull();
    expect(
      screen.getByRole("heading", { level: 1, name: "open-sesame" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Import passwords", exact: true }),
    ).toBeTruthy();
  });
});

describe("a file held for a vault", () => {
  it("is still held on the passkey seal, and can be removed there", () => {
    render(<UnlockScreen />);
    choose(env());
    goLocalOnly();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      "Use a passkey",
    );
    expect(screen.getByText("app.env")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Remove file" }));
    expect(peekPendingImport()).toBeNull();
  });

  it("is not offered beside a sealed vault, where there is already one to import into", () => {
    setupHolder.current = ANSWERED;
    v.state = {
      status: "locked",
      header: { unlocks: {} },
      lockedOutUntil: null,
      failedAttempts: 0,
      durable: true,
      awaitingSecondStep: false,
    };
    render(<UnlockScreen />);
    expect(
      screen.queryByRole("button", { name: "Import passwords", exact: true }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", {
        name: "Import passwords from a file",
        exact: true,
      }),
    ).toBeNull();
  });

  it("lets a held file go when the vault it was for is found sealed and locked", () => {
    setupHolder.current = ANSWERED;
    holdPendingImport(env());
    v.state = {
      status: "locked",
      header: { unlocks: {} },
      lockedOutUntil: null,
      failedAttempts: 0,
      durable: true,
      awaitingSecondStep: false,
    };
    render(<UnlockScreen />);
    expect(peekPendingImport()).toBeNull();
  });

  it("keeps the file while the unlock ceremony still has this screen up after the seal", () => {
    setupHolder.current = ANSWERED;
    const file = env();
    holdPendingImport(file);
    v.state = {
      status: "unlocked",
      header: { unlocks: {} },
      lockedOutUntil: null,
      failedAttempts: 0,
      durable: true,
      awaitingSecondStep: false,
    };
    render(<UnlockScreen />);
    expect(peekPendingImport()).toBe(file);
  });

  it("keeps rendering when the vault flips between sealed and empty in one mounted screen, as a wipe makes it", () => {
    // A hook called only on first run changes the hook order here, and React
    // unmounts the whole tree: a blank page after the wipe code.
    setupHolder.current = ANSWERED;
    const sealed = {
      status: "locked" as const,
      header: { unlocks: {} },
      lockedOutUntil: null,
      failedAttempts: 0,
      durable: true,
      awaitingSecondStep: false,
    };
    v.state = sealed;
    const { rerender } = render(<UnlockScreen />);
    expect(screen.getByText("Forgotten how to unlock?")).toBeTruthy();

    v.state = { ...sealed, status: "empty", header: null };
    rerender(<UnlockScreen />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      "Use a passkey",
    );

    v.state = sealed;
    rerender(<UnlockScreen />);
    expect(screen.getByText("Forgotten how to unlock?")).toBeTruthy();
  });
});
