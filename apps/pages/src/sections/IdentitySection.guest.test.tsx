import * as deviceIdentity from "@opensesame/app-core/lib/device-identity.js";
import { ensureDefaultAccess } from "@opensesame/app-core/lib/local-access-bootstrap.js";
import { readGuestSessionPerson } from "@opensesame/app-core/lib/local-guest.js";
import { listLocalShares } from "@opensesame/app-core/lib/local-share-grants.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import { listDeviceVaults } from "@opensesame/app-core/lib/vaults.js";
import { lockAllTombs } from "@opensesame/app-core/lib/vfs.js";
/** @vitest-environment jsdom */
import { cleanup, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { testLockManager } from "../test-support/lock-manager.js";
import {
  installIdentityWorkspace,
  renderIdentity,
} from "./identity/workspace-test-support.js";

installIdentityWorkspace();

beforeEach(() => {
  vi.stubGlobal("Uint8Array", new TextEncoder().encode("").constructor);
  vi.stubGlobal("ArrayBuffer", new TextEncoder().encode("").buffer.constructor);
  vi.stubGlobal("navigator", { locks: testLockManager });
  vi.spyOn(deviceIdentity, "isRemoteIdentityConfigured").mockReturnValue(true);
});

afterEach(() => {
  cleanup();
  vaultStore.lock();
  lockAllTombs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("lists the guest without creating shares when hosted Identity is configured", async () => {
  await vaultStore.createGuest();
  const guest = readGuestSessionPerson();
  if (!guest) throw new Error("The guest session has no person.");
  const tomb = vaultStore.getSnapshot().tomb;
  expect(tomb).toMatch(/^guest_/);
  expect(vaultStore.getSnapshot().guest).toBe(true);
  await ensureDefaultAccess(tomb);

  renderIdentity(`/identity?view=people#${encodeURIComponent(guest.id)}`);

  await waitFor(() => {
    expect(screen.getByRole("heading", { name: guest.name })).toBeTruthy();
  });
  expect(document.getElementById(guest.id)).toBeTruthy();

  const shares = await listLocalShares(tomb);
  const guestVault = listDeviceVaults().find(
    (vault) => vault.kind === "guest" && vault.state === "open",
  );
  if (!guestVault) throw new Error("The guest vault is not listed.");
  expect(guestVault.id).toBe(tomb);
  expect(shares).toEqual([]);
});
