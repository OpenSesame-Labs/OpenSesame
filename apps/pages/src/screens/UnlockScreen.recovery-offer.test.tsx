/** @vitest-environment jsdom */
import "fake-indexeddb/auto";
import {
  recoveryKeyOffered,
  settleRecoveryOffer,
} from "@opensesame/app-core/lib/vault/pending-import.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RecoveryKeyOffer } from "../components/RecoveryKeyOffer.js";
import { makeVaultDependencies } from "./setup/apply-configuration.js";
import { UnlockScreen } from "./UnlockScreen.js";
import {
  ANSWERED,
  resetUnlockHarness,
  setupHolder,
  stubPasskeyCreateHandshake,
  submitButton,
  v,
} from "./unlock-screen-harness.js";

/**
 * The first-run seal is passkey-only (ADR 0180), and it still ends in the
 * recovery-key offer (ADR 0232). The sheet it opens is covered piece by piece
 * in `components/RecoveryKeyOffer.test.tsx` — the key is committed before it
 * is shown, Remind me later takes it out, a failed removal stays open, Escape
 * leaves it in place, and print and a cancelled download change nothing.
 * This is the door's half: the passkey seal reaches that sheet, once, and a
 * refused ceremony reaches nothing.
 */

const originalMaking = { ...makeVaultDependencies };
const snapshot = vaultStore.getSnapshot();

function firstRun(): void {
  setupHolder.current = ANSWERED;
  v.state = {
    status: "empty",
    header: null,
    lockedOutUntil: null,
    failedAttempts: 0,
    durable: true,
    awaitingSecondStep: false,
  };
  for (const fn of Object.values(v.store)) fn.mockReset();
  v.host = { ok: true };
  stubPasskeyCreateHandshake();
}

describe("the passkey seal and the recovery key offer", () => {
  beforeEach(() => {
    resetUnlockHarness();
    firstRun();
    Object.assign(makeVaultDependencies, {
      applyDefaults: vi.fn().mockResolvedValue("applied"),
      completeSetup: vi.fn().mockResolvedValue(undefined),
      loadSetup: () => null,
    });
    vi.spyOn(vaultStore, "getSnapshot").mockReturnValue({
      ...snapshot,
      status: "unlocked",
    });
  });

  afterEach(() => {
    cleanup();
    settleRecoveryOffer();
    vi.restoreAllMocks();
    Object.assign(makeVaultDependencies, originalMaking);
  });

  it("offers the recovery key once the passkey seal opens the vault, and only then", async () => {
    const order: string[] = [];
    v.store.createWithPasskey.mockImplementation(async () => {
      order.push("sealed");
    });
    Object.assign(makeVaultDependencies, {
      applyDefaults: vi.fn(async () => {
        order.push("defaults");
        return "applied" as const;
      }),
      offerRecoveryKey: () => {
        order.push("offered");
      },
    });
    render(<UnlockScreen />);
    expect(recoveryKeyOffered()).toBe(false);
    fireEvent.click(submitButton());
    await waitFor(() =>
      expect(order).toEqual(["sealed", "defaults", "offered"]),
    );
    expect(v.store.createWithPasskey).toHaveBeenCalledOnce();
    expect(screen.queryByLabelText("Password")).toBeNull();
    expect(screen.queryByLabelText("Type it again")).toBeNull();
  });

  it("opens the Save your recovery key sheet after the seal", async () => {
    v.store.createWithPasskey.mockResolvedValue(undefined);
    render(
      <>
        <UnlockScreen />
        <RecoveryKeyOffer />
      </>,
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(submitButton());
    await waitFor(() => expect(recoveryKeyOffered()).toBe(true));
    expect(
      await screen.findByRole("dialog", { name: "Save your recovery key" }),
    ).toBeTruthy();
    // Leaving it for now is the sheet's own road; it closes the offer.
    fireEvent.click(screen.getByRole("button", { name: "Go on" }));
    await waitFor(() => expect(recoveryKeyOffered()).toBe(false));
  });

  it("offers nothing when the ceremony is refused, and the seal can be tried again", async () => {
    const offerKey = vi.fn();
    Object.assign(makeVaultDependencies, { offerRecoveryKey: offerKey });
    v.store.createWithPasskey.mockRejectedValueOnce(
      new Error("The operation was aborted."),
    );
    render(<UnlockScreen />);
    fireEvent.click(submitButton());
    await waitFor(() => expect(submitButton().disabled).toBe(false));
    expect(offerKey).not.toHaveBeenCalled();
    expect(recoveryKeyOffered()).toBe(false);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(
      screen.getByRole("button", { name: "Create vault with passkey" }),
    ).toBeTruthy();
  });
});
