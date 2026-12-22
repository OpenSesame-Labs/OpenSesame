/** @vitest-environment jsdom */
/** @vitest-environment-options {"url":"https://pwa.example.test/OpenSesame/"} */
/**
 * The gate leaves once a guest vault opens, whichever screen is on it by
 * then. "Continue as guest" holds the gate for the lock's reveal, and the
 * roads beside it stay live while the admission is pending; a person who
 * opened one kept the gate mounted beside the unlocked shell.
 */

import { webcrypto } from "node:crypto";
import { configureHost, host } from "@opensesame/app-core/host.js";
import { webLocksDouble } from "@opensesame/app-core/lib/__tests__/web-locks-double.js";
import { compositionStore } from "@opensesame/app-core/lib/capabilities/store.js";
import {
  FRESH_GUEST_SIGN_OUT_MESSAGE,
  guestAuthSeams,
} from "@opensesame/app-core/lib/guest-auth.js";
import { kvForgetAll } from "@opensesame/app-core/lib/kv.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import { createMemoryStorage } from "@opensesame/app-core/memory-storage.js";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App, type AppSlots } from "./App.js";
import { unlockCeremonyStore } from "./lib/unlock-ceremony-store.js";

const realContinue = guestAuthSeams.continueAsGuest;
const realHost = host();
let admit: () => void = () => {};
let refuse: (reason: Error) => void = () => {};

const slots: Partial<AppSlots> = {
  hasAuthResponse: () => false,
  useTheme: () => {},
  useSessionGuards: () => {},
  useShellReady: () => true,
  useRouteContributions: () => [],
  useShellWrappers: () => [],
  useUnlockEffects: () => [],
  recoverPendingFederatedLink: () => {},
  AppShell: () => <main>the open vault</main>,
};

beforeEach(() => {
  compositionStore.resetForTest();
  unlockCeremonyStore.reset();
  vaultStore.lock();
  kvForgetAll();
  vaultStore.loadActiveProjectScope();
  vi.stubGlobal("crypto", webcrypto);
  vi.stubGlobal("navigator", {
    locks: webLocksDouble(),
    onLine: true,
    userAgent: "test",
    language: "en",
  });
  configureHost({
    ...realHost,
    storage: { local: createMemoryStorage(), session: createMemoryStorage() },
  });
  const admission = new Promise<void>((resolve, reject) => {
    admit = resolve;
    refuse = reject;
  });
  guestAuthSeams.continueAsGuest = async () => {
    await admission;
    await vaultStore.createGuest();
  };
});

afterEach(() => {
  cleanup();
  vaultStore.lock();
  guestAuthSeams.continueAsGuest = realContinue;
  unlockCeremonyStore.reset();
  configureHost(realHost);
  vi.unstubAllGlobals();
});

const guestButton = () =>
  screen.getByRole("button", { name: "Skip sign-in and continue as guest" });

function startGuest() {
  render(
    <MemoryRouter initialEntries={["/vault"]}>
      <App slots={slots} />
    </MemoryRouter>,
  );
  fireEvent.click(guestButton());
}

describe("a guest start holds the gate only for the reveal", () => {
  it.each([null, "Set up your own", "Join a session"])(
    "leaves only the open vault when %s was opened meanwhile",
    async (road) => {
      startGuest();
      if (road) fireEvent.click(screen.getByRole("button", { name: road }));
      await act(async () => admit());
      await screen.findByText("the open vault");
      await waitFor(
        () => expect(document.querySelector(".unlock, .setup")).toBeNull(),
        { timeout: 4000 },
      );
      expect(unlockCeremonyStore.getSnapshot()).toBe(false);
    },
  );

  it("lets go of the gate and offers the way on when admission refuses", async () => {
    startGuest();
    expect(unlockCeremonyStore.getSnapshot()).toBe(true);
    await act(async () => refuse(new Error(FRESH_GUEST_SIGN_OUT_MESSAGE)));
    await screen.findByRole("button", { name: "Sign out" });
    expect(guestButton()).toHaveProperty("disabled", false);
    expect(unlockCeremonyStore.getSnapshot()).toBe(false);
  });
});
