/**
 * A password must not create or open a vault. The tray shows the summary.
 * The detail never offers a PIN as the way in.
 *
 * Store create, unlock, and re-key are not wired here. These tests cover the
 * refusal modules and the test-only open helper.
 */

import type { VaultHeader } from "@opensesame/vault-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearNotices, listNotices } from "../notices.js";
import { adoptSealedHeader, runVaultOpen } from "./password-seal-notice.js";
import {
  PASSWORD_SEAL_REFUSED_DETAIL,
  PASSWORD_SEAL_REFUSED_SUMMARY,
  PasswordSealRefused,
  gateHeader,
  legacyWrapOnly,
  refusePasswordUnseal,
} from "./password-seal-refusal.js";
import {
  allowPasswordSealForTests,
  refusePasswordSealForTests,
} from "./password-seal-test-only.js";
import { runPasswordUnlockForTests } from "./password-unlock-for-tests.js";
import { unwrapSeams } from "./primary-unwrap.js";
import type { UnlockAttempt } from "./store-unlock-session.js";

const PASSWORD = "correct horse battery staple";
const passwordHeader = {
  v: 1 as const,
  createdAt: "2026-01-01T00:00:00.000Z",
  kdf: {
    alg: "PBKDF2-SHA256" as const,
    saltB64: "c2FsdA",
    iterations: 600_000,
  },
  wrap: { ivB64: "aXY", ctB64: "Y3Q" },
};

beforeEach(() => {
  refusePasswordSealForTests();
  clearNotices();
});

afterEach(() => {
  clearNotices();
  allowPasswordSealForTests();
});

function legacyHost() {
  const attempt = { check() {} } as UnlockAttempt;
  const openWithRaw = vi.fn(async () => {});
  return {
    attempt,
    openWithRaw,
    api: {
      assertNotLockedOut: () => {},
      begin: () => attempt,
      retired: async () => false,
      header: () => passwordHeader as unknown as VaultHeader,
      recordFailedUnlock: () => {},
      openWithRaw,
    },
  };
}

describe("password seal refusal", () => {
  it("does not offer a PIN as the way to open a vault", () => {
    expect(PASSWORD_SEAL_REFUSED_DETAIL).toBe(
      "Recreate it with a passkey. That destroys this vault on this device. A password saved on an item is not a vault seal.",
    );
    expect(PASSWORD_SEAL_REFUSED_DETAIL).toMatch(/destroys this vault on this device/);
    expect(PASSWORD_SEAL_REFUSED_DETAIL).not.toMatch(/pin/i);
    const refused = new PasswordSealRefused("personal");
    expect(refused.message).toBe(PASSWORD_SEAL_REFUSED_SUMMARY);
    expect(refused.statusNotice().body).toBe(PASSWORD_SEAL_REFUSED_SUMMARY);
    expect(refused.statusNotice().body).not.toContain(
      PASSWORD_SEAL_REFUSED_DETAIL,
    );
  });

  it("refuses a password-wrapped header and keeps every other record", () => {
    expect(() => gateHeader(passwordHeader, "personal")).toThrow(
      PasswordSealRefused,
    );
    expect(gateHeader(null)).toBeNull();
    const passkey = {
      v: 1 as const,
      createdAt: passwordHeader.createdAt,
      unlocks: { passkey: { credentialIdB64: "cred" } },
    };
    expect(gateHeader(passkey)).toBe(passkey);
    const passkeyAndPassword = {
      ...passwordHeader,
      unlocks: { passkey: { credentialIdB64: "cred" } },
    };
    const pinOnly = {
      v: 1 as const,
      createdAt: passwordHeader.createdAt,
      unlocks: { pin: { kdf: passwordHeader.kdf, wrap: passwordHeader.wrap } },
    };
    const passkeyAndPin = {
      v: 1 as const,
      createdAt: passwordHeader.createdAt,
      unlocks: {
        passkey: { credentialIdB64: "cred" },
        pin: { kdf: passwordHeader.kdf, wrap: passwordHeader.wrap },
      },
    };
    expect(legacyWrapOnly(passkeyAndPassword)).toBe(false);
    expect(gateHeader(passkeyAndPassword)).toBe(passkeyAndPassword);
    expect(legacyWrapOnly(passkeyAndPin)).toBe(false);
    expect(gateHeader(passkeyAndPin)).toBe(passkeyAndPin);
    expect(legacyWrapOnly(pinOnly)).toBe(true);
    expect(() => gateHeader(pinOnly, "personal")).toThrow(PasswordSealRefused);
    allowPasswordSealForTests();
    expect(gateHeader(passwordHeader)).toBe(passwordHeader);
    expect(gateHeader(pinOnly)).toBe(pinOnly);
  });

  it("turns a password wrap into the summary notice and leaves the header", () => {
    expect(adoptSealedHeader(passwordHeader, "personal")).toEqual({
      header: passwordHeader,
      recreate: true,
    });
    const notice = listNotices().find(
      (item) => item.id === "vault:password-seal-refused",
    );
    expect(notice?.body).toBe(PASSWORD_SEAL_REFUSED_SUMMARY);
    expect(notice?.body).not.toMatch(/pin/i);
    clearNotices();
    const passkeyAndPassword = {
      ...passwordHeader,
      unlocks: { passkey: { credentialIdB64: "cred" } },
    };
    expect(adoptSealedHeader(passkeyAndPassword, "personal")).toEqual({
      header: passkeyAndPassword,
      recreate: false,
    });
    expect(
      listNotices().find((item) => item.id === "vault:password-seal-refused"),
    ).toBeUndefined();
    expect(() =>
      runVaultOpen(() => {
        throw new PasswordSealRefused();
      }),
    ).not.toThrow();
    expect(() =>
      runVaultOpen(() => {
        throw new Error("disk failed");
      }),
    ).toThrow(/disk failed/);
  });

  it("refuses a product unseal and opens only through the test helper", async () => {
    expect(() => refusePasswordUnseal("personal")).toThrow(PasswordSealRefused);
    const refused = legacyHost();
    await expect(
      runPasswordUnlockForTests(PASSWORD, refused.api),
    ).rejects.toBeInstanceOf(PasswordSealRefused);
    expect(refused.openWithRaw).not.toHaveBeenCalled();

    allowPasswordSealForTests();
    const raw = new Uint8Array([7]);
    const spy = vi.spyOn(unwrapSeams, "password").mockResolvedValue(raw);
    try {
      const allowed = legacyHost();
      await runPasswordUnlockForTests(PASSWORD, allowed.api);
      expect(spy).toHaveBeenCalledOnce();
      expect(allowed.openWithRaw).toHaveBeenCalledWith(
        raw,
        undefined,
        allowed.attempt,
      );
    } finally {
      spy.mockRestore();
    }
  });
});
