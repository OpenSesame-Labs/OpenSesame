import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import {
  GUEST_ACCESS_KEY,
  guestsAllowed,
  setGuestsAllowed,
  subscribeGuestAccess,
} from "./guest-access.js";
import { kvDelete, kvGet, kvSet } from "./kv.js";
import {
  LAST_VAULT_KEY,
  lastVaultIsGuest,
  readLastVaultId,
  writeLastVaultId,
} from "./last-vault.js";
import { GUEST_TOMB } from "./vfs.js";

afterEach(() => {
  kvDelete(GUEST_ACCESS_KEY);
  kvDelete(LAST_VAULT_KEY);
});

describe("guest access", () => {
  it("allows guests when nothing was ever written", () => {
    kvDelete(GUEST_ACCESS_KEY);
    expect(guestsAllowed()).toBe(true);
  });

  it("fails toward the guest road on an unreadable or foreign record", () => {
    for (const raw of ["not json", "null", "[]", '{"allowed":"no"}', "{}"]) {
      kvSet(GUEST_ACCESS_KEY, raw);
      expect(guestsAllowed(), raw).toBe(true);
    }
  });

  it("turns off only on an explicit allowed:false, and tells subscribers", async () => {
    const heard = vi.fn();
    const stop = subscribeGuestAccess(heard);
    onTestFinished(stop);
    await setGuestsAllowed(false);
    expect(guestsAllowed()).toBe(false);
    await setGuestsAllowed(true);
    expect(guestsAllowed()).toBe(true);
    expect(heard).toHaveBeenCalledTimes(2);
    stop();
    await setGuestsAllowed(false);
    expect(heard).toHaveBeenCalledTimes(2);
  });
});

describe("last-vault", () => {
  it("remembers guest as the last authorized vault", () => {
    expect(readLastVaultId()).toBeNull();
    expect(lastVaultIsGuest()).toBe(false);
    writeLastVaultId(GUEST_TOMB);
    expect(readLastVaultId()).toBe(GUEST_TOMB);
    expect(lastVaultIsGuest()).toBe(true);
    expect(kvGet(LAST_VAULT_KEY)).toBe(GUEST_TOMB);
  });

  it("ignores blank ids", () => {
    writeLastVaultId("  ");
    expect(readLastVaultId()).toBeNull();
  });

  it("does not reopen into the guest tomb while guests are switched off", async () => {
    writeLastVaultId(GUEST_TOMB);
    await setGuestsAllowed(false);
    expect(lastVaultIsGuest()).toBe(false);
    expect(readLastVaultId()).toBe(GUEST_TOMB);
    await setGuestsAllowed(true);
    expect(lastVaultIsGuest()).toBe(true);
  });
});
