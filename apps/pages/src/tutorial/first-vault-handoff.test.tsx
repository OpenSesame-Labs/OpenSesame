/** @vitest-environment jsdom */
import {
  offerRecoveryKey,
  settleRecoveryOffer,
} from "@opensesame/app-core/lib/vault/pending-import.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import {
  continueFirstVaultGuide,
  resetFirstVaultHandoff,
  takeFirstVaultGuide,
  useFirstVaultHandoff,
} from "./first-vault-handoff.js";
import { stubSupportController } from "./support-controller.test-support.js";

afterEach(() => {
  cleanup();
  // Module state is shared across this file's tests; nothing may leak one
  // test's ceremony into the next.
  resetFirstVaultHandoff();
  settleRecoveryOffer();
  vi.restoreAllMocks();
});

function mountShell() {
  const controller = stubSupportController("/vault").support;
  const startGuide = vi.spyOn(controller, "startGuide").mockResolvedValue();
  function Shell() {
    useFirstVaultHandoff(controller);
    return null;
  }
  render(
    <StrictMode>
      <Shell />
    </StrictMode>,
  );
  return startGuide;
}

it("resumes once after StrictMode remounts the shell effects", async () => {
  continueFirstVaultGuide();
  const startGuide = mountShell();
  await waitFor(() => expect(startGuide).toHaveBeenCalledOnce());
  expect(startGuide).toHaveBeenCalledWith(expect.any(String), "authored");
  expect(takeFirstVaultGuide()).toBe(false);
});

it("starts nothing when no walk made the vault", async () => {
  const startGuide = mountShell();
  await act(async () => {});
  expect(startGuide).not.toHaveBeenCalled();
});

it("waits for the recovery key to be answered before it goes on", async () => {
  vi.spyOn(vaultStore, "getSnapshot").mockReturnValue({
    ...vaultStore.getSnapshot(),
    status: "unlocked",
  });
  offerRecoveryKey();
  continueFirstVaultGuide();
  const startGuide = mountShell();
  await act(async () => {});
  expect(startGuide).not.toHaveBeenCalled();
  act(() => settleRecoveryOffer());
  await waitFor(() => expect(startGuide).toHaveBeenCalledOnce());
});
