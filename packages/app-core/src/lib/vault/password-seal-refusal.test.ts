/**
 * A password must not create or open a vault. The tray shows the summary.
 * The detail never offers a PIN as the way in.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { kvDelete, kvSet } from "../kv.js";
import { clearNotices, listNotices } from "../notices.js";
import { HEADER_PATH, PERSONAL_TOMB, tombFileKey } from "../vfs.js";
import { adoptSealedHeader, runVaultOpen } from "./password-seal-notice.js";
import {
  PASSWORD_SEAL_REFUSED_DETAIL,
  PASSWORD_SEAL_REFUSED_SUMMARY,
  PasswordSealRefused,
  gateHeader,
  refusePasswordUnseal,
} from "./password-seal-refusal.js";
import {
  allowPasswordSealForTests,
  refusePasswordSealForTests,
} from "./password-seal-test-only.js";
import { VaultStore } from "./store.js";

const HEADER_KEY = tombFileKey(PERSONAL_TOMB, HEADER_PATH);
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
  kvDelete(HEADER_KEY);
});

afterEach(() => {
  clearNotices();
  kvDelete(HEADER_KEY);
  allowPasswordSealForTests();
});

describe("password seal refusal", () => {
  it("does not offer a PIN as the way to open a vault", () => {
    expect(PASSWORD_SEAL_REFUSED_DETAIL).toBe(
      "Open this vault with a passkey. A password saved on an item inside the vault is unchanged.",
    );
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
    allowPasswordSealForTests();
    expect(gateHeader(passwordHeader)).toBe(passwordHeader);
  });

  it("turns a password wrap into the summary notice and leaves the header", () => {
    kvSet(HEADER_KEY, JSON.stringify(passwordHeader));
    const store = new VaultStore();
    expect(store.getSnapshot().status).toBe("locked");
    const notice = listNotices().find(
      (item) => item.id === "vault:password-seal-refused",
    );
    expect(notice?.body).toBe(PASSWORD_SEAL_REFUSED_SUMMARY);
    expect(notice?.body).not.toMatch(/pin/i);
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
    expect(adoptSealedHeader(passwordHeader, "personal")).toBe(passwordHeader);
  });

  it("refuses product create, pin create, enroll, re-key, and password unlock", async () => {
    const store = new VaultStore();
    await expect(store.create(PASSWORD)).rejects.toBeInstanceOf(
      PasswordSealRefused,
    );
    await expect(store.createWithPin("24681357")).rejects.toBeInstanceOf(
      PasswordSealRefused,
    );
    await expect(store.enrollPassword(PASSWORD)).rejects.toBeInstanceOf(
      PasswordSealRefused,
    );
    await expect(
      store.changeMasterPassword(PASSWORD, "fourteen ungulate carriage nail"),
    ).rejects.toBeInstanceOf(PasswordSealRefused);
    await expect(store.unlock(PASSWORD)).rejects.toBeInstanceOf(
      PasswordSealRefused,
    );
    expect(() => refusePasswordUnseal("personal")).toThrow(PasswordSealRefused);
  });
});
