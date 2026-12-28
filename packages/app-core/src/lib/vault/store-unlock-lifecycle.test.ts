import { parseTotp, totpCode } from "@opensesame/vault-core";
import { describe, expect, it, vi } from "vitest";
import { kvGet } from "../kv.js";
import * as trustedUnlock from "../trusted-unlock.js";
import { vfsFlush } from "../vfs.js";
import { sealTestVault } from "./passkey.test-support.js";
import { ATTEMPTS_KEY, WrongPasswordError } from "./store.js";
import {
  NEXT_PASSWORD,
  PASSWORD,
  installStoreOperationsFixture,
  newStore,
  passkeyStore,
} from "./store-ops.fixture.js";
import { enrollTotp } from "./store-totp.fixture.js";
import * as unlockMethods from "./unlock-methods.js";

installStoreOperationsFixture();

describe("VaultStore TOTP challenge flow", () => {
  async function totpVault() {
    const store = newStore();
    await sealTestVault(store);
    const uri = await enrollTotp(store);
    const secret = new URL(uri).searchParams.get("secret");
    if (!secret) throw new Error("expected totp secret");
    // Withdraw the vault's own authenticator (ADR 0113) so the code is asked.
    const selfId = store.getSnapshot().header?.unlocks?.totp?.selfItemId ?? "";
    await store.trashItem(selfId);
    store.lock();
    return { store, code: () => totpCode(parseTotp(secret)) };
  }

  it("rejects a wrong authenticator code and counts it", async () => {
    const { store } = await totpVault();
    const reopened = newStore();
    await reopened.unlockWithPasskey();
    expect(reopened.getSnapshot().awaitingSecondStep).toBe(true);

    await expect(reopened.confirmTotp("000000")).rejects.toBeInstanceOf(
      WrongPasswordError,
    );
    expect(kvGet(ATTEMPTS_KEY)).toContain('"fails":1');
    expect(store.isUnlocked()).toBe(false);
  });

  it("cancelling the challenge drops back to the locked prompt", async () => {
    await totpVault();
    const reopened = newStore();
    await reopened.unlockWithPasskey();
    expect(reopened.getSnapshot().awaitingSecondStep).toBe(true);
    reopened.cancelTotpChallenge();
    expect(reopened.getSnapshot().awaitingSecondStep).toBe(false);
    expect(reopened.getSnapshot().status).toBe("locked");
  });

  it("rejects confirmTotp after cancel even when verification was in flight", async () => {
    const { code } = await totpVault();
    const reopened = newStore();
    await reopened.unlockWithPasskey();
    let releaseVerification: () => void = () => {};
    let markVerificationStarted: () => void = () => {};
    const verificationStarted = new Promise<void>((resolve) => {
      markVerificationStarted = resolve;
    });
    const verificationParked = new Promise<void>((resolve) => {
      releaseVerification = resolve;
    });
    const matchSpy = vi
      .spyOn(unlockMethods, "totpCodeMatches")
      .mockImplementation(async () => {
        markVerificationStarted();
        await verificationParked;
        return true;
      });
    try {
      const confirm = reopened.confirmTotp(await code());
      await verificationStarted;
      reopened.cancelTotpChallenge();
      releaseVerification();
      await expect(confirm).rejects.toThrow(/no longer pending/);
      expect(reopened.isUnlocked()).toBe(false);
      expect(reopened.getSnapshot().status).toBe("locked");
      expect(reopened.getSnapshot().awaitingSecondStep).toBe(false);
    } finally {
      matchSpy.mockRestore();
    }
  });

  it("does not activate when cancelTotpChallenge lands during second-step completion", async () => {
    const { code } = await totpVault();
    const reopened = newStore();
    await reopened.unlockWithPasskey();
    const read = vi
      .spyOn(trustedUnlock, "readTrustedUnlock")
      .mockImplementation(async () => {
        reopened.cancelTotpChallenge();
        return null;
      });
    try {
      await expect(reopened.confirmTotp(await code())).rejects.toThrow(
        /no longer pending/,
      );
      expect(reopened.isUnlocked()).toBe(false);
      expect(reopened.getSnapshot().status).toBe("locked");
    } finally {
      read.mockRestore();
    }
  });

  it("demands a primary unlock before any code is checked", async () => {
    const store = await passkeyStore();
    store.lock();
    await expect(store.confirmTotp("123456")).rejects.toThrow(
      /primary unlock method first/,
    );
  });
});

describe("VaultStore unlock method management", () => {
  it("cannot add a password even after a PIN is enrolled", async () => {
    const store = await passkeyStore();
    await store.enrollPin("48291037");
    await expect(store.enrollPassword(NEXT_PASSWORD)).rejects.toThrow(
      /passkey/,
    );
    expect(store.getSnapshot().header?.wrap).toBeUndefined();
    store.lock();
    await newStore().unlockWithPasskey();
  });

  it("removes an enrolled PIN and no-ops when there is none", async () => {
    const store = await passkeyStore();
    await store.removePin(); // nothing enrolled: no throw, no change

    await store.enrollPin("48291037");
    expect(store.getSnapshot().header?.unlocks?.pin).toBeDefined();
    await store.removePin();
    expect(store.getSnapshot().header?.unlocks?.pin).toBeUndefined();
    store.lock();

    const reopened = newStore();
    await expect(reopened.unlockWithPin("48291037")).rejects.toThrow(
      /did not unlock/,
    );
  });

  it("keeps the only passkey and ignores absent TOTP", async () => {
    const store = await passkeyStore();
    await expect(store.removePasskey()).rejects.toThrow(/at least one primary/);
    await store.removeTotp();
    expect(store.getSnapshot().header?.unlocks?.passkey).toBeDefined();
  });

  it("removes an enrolled TOTP gate", async () => {
    const store = await passkeyStore();
    await enrollTotp(store);
    expect(store.getSnapshot().header?.unlocks?.totp).toBeDefined();
    await store.removeTotp();
    expect(store.getSnapshot().header?.unlocks?.totp).toBeUndefined();
  });

  it("requires an unlocked vault to change unlock methods", async () => {
    const store = newStore();
    await expect(store.enrollPin("48291037")).rejects.toThrow(/Unlock/);
    await expect(store.enrollPassword(NEXT_PASSWORD)).rejects.toThrow(
      /passkey/,
    );
    await expect(store.beginTotpEnrollment()).rejects.toThrow(/Unlock/);
  });
});

describe("VaultStore typed sealing is forbidden", () => {
  it("rejects passwords and PINs without publishing a new vault", async () => {
    const store = newStore();
    await expect(store.create(PASSWORD)).rejects.toThrow(/passkey/);
    await expect(store.createWithPin("48291037")).rejects.toThrow(/passkey/);
    expect(store.getSnapshot().header).toBeNull();
  });
  it("rejects a password rekey without changing the passkey", async () => {
    const store = await passkeyStore();
    const header = store.getSnapshot().header;
    await expect(
      store.changeMasterPassword(PASSWORD, NEXT_PASSWORD),
    ).rejects.toThrow(/passkey/);
    expect(store.getSnapshot().header).toEqual(header);
    store.lock();
    await newStore().unlockWithPasskey();
  });
});

describe("VaultStore prefs and idle auto-lock", () => {
  it("persists prefs across instances — readable again once unlocked", async () => {
    const store = newStore();
    await sealTestVault(store);
    store.setPrefs({ theme: "dark", lockOnHide: true });
    // setPrefs persists on the write chain; a reload boundary is where the write must have landed.
    await vfsFlush();
    store.lock();

    // Prefs live in the sealed tomb config now: a locked store cannot read
    // them, so defaults stand until unlock.
    const locked = newStore();
    expect(locked.getSnapshot().prefs.theme).toBe("system");
    await locked.unlockWithPasskey();
    expect(locked.getSnapshot().prefs.theme).toBe("dark");
    expect(locked.getSnapshot().prefs.lockOnHide).toBe(true);
  });

  it("locks after the configured idle window", async () => {
    vi.useFakeTimers();
    try {
      const store = await passkeyStore();
      store.setPrefs({ autoLockMinutes: 1 });
      expect(store.isUnlocked()).toBe(true);

      vi.advanceTimersByTime(61_000);
      expect(store.isUnlocked()).toBe(false);
      expect(store.getSnapshot().status).toBe("locked");
    } finally {
      vi.useRealTimers();
    }
  });

  it("stays unlocked while the operator keeps using the vault", async () => {
    vi.useFakeTimers();
    try {
      const store = await passkeyStore();
      store.setPrefs({ autoLockMinutes: 1 });

      vi.advanceTimersByTime(30_000);
      store.touch();
      vi.advanceTimersByTime(45_000);
      expect(store.isUnlocked()).toBe(true);

      vi.advanceTimersByTime(61_000);
      expect(store.isUnlocked()).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("never arms a timer while the vault is locked", () => {
    vi.useFakeTimers();
    try {
      const store = newStore();
      store.setPrefs({ autoLockMinutes: 1 });
      vi.advanceTimersByTime(120_000);
      expect(store.getSnapshot().status).toBe("empty");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("VaultStore authenticator enrollment", () => {
  it("writes the gate only once a code from the app matches", async () => {
    const store = await passkeyStore();
    const uri = await store.beginTotpEnrollment();
    expect(uri.startsWith("otpauth://totp/")).toBe(true);
    // Nothing on disk yet: the seed is an offer until a code proves the scan.
    expect(store.getSnapshot().header?.unlocks?.totp).toBeUndefined();
    await expect(store.confirmTotpEnrollment("000000")).rejects.toBeInstanceOf(
      WrongPasswordError,
    );
    expect(store.getSnapshot().header?.unlocks?.totp).toBeUndefined();
    // A wrong code during enrollment is not a failed unlock.
    expect(store.getSnapshot().failedAttempts).toBe(0);
    const secret = new URL(uri).searchParams.get("secret") ?? "";
    await store.confirmTotpEnrollment(await totpCode(parseTotp(secret)));
    expect(store.getSnapshot().header?.unlocks?.totp).toBeDefined();
  });

  it("refuses to confirm with no enrollment in progress, and forgets a cancelled one", async () => {
    const store = await passkeyStore();
    await expect(store.confirmTotpEnrollment("123456")).rejects.toThrow(
      /Start authenticator enrollment/,
    );
    await store.beginTotpEnrollment();
    store.cancelTotpEnrollment();
    await expect(store.confirmTotpEnrollment("123456")).rejects.toThrow(
      /Start authenticator enrollment/,
    );
  });

  it("refuses a guest session: a code can only guard a key", async () => {
    const store = newStore();
    await store.createGuest();
    await expect(store.beginTotpEnrollment()).rejects.toThrow(
      /Seal this vault with a passkey before adding an authenticator code/,
    );
    // The bug this closes: a guest that enrolled MFA wrote a header with a
    // gate and no wrap — a vault nothing could ever open.
    expect(store.getSnapshot().header?.unlocks?.totp).toBeUndefined();
  });
});
