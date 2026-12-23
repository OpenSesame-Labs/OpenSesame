/** @vitest-environment jsdom */
/**
 * A fresh guest must never act under an account already on this device: an
 * approved Host grant, or an Identity cookie another tab left that still
 * authenticates without a bearer here (AUTH-C1).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  markPendingLink,
  pendingLinkMarked,
} from "./federated-pending-link.js";
import {
  FRESH_GUEST_SIGN_OUT_MESSAGE,
  FRESH_GUEST_STATUS_UNKNOWN_MESSAGE,
  adoptFederatedIdentity,
  continueAsGuest,
  guestAuthDependencies,
  linkGuestAccount,
  resumeGuestSession,
} from "./guest-auth.js";
import {
  getHistoryAccount,
  putHistoryAccount,
  resetHistoryBackupMemory,
} from "./history-backup-idb.js";
import type { IdentitySession } from "./identity.js";
import { clearGuestSessionPerson } from "./local-guest.js";
import { clearNotices, listNotices } from "./notices.js";
import { vaultStore } from "./vault/store.js";

const createGuest = vi.fn();
const mintGuestPerson = vi.fn();
const original = { ...guestAuthDependencies };

beforeEach(() => {
  clearGuestSessionPerson();
  createGuest.mockReset().mockResolvedValue(undefined);
  mintGuestPerson.mockReset().mockResolvedValue(undefined);
  Object.assign(guestAuthDependencies, {
    createGuest,
    mintGuestPerson,
    isRemoteIdentityConfigured: () => false,
    currentSession: () => null,
    loadFederationSession: () => null,
    hasHostSession: () => false,
    hasHiddenIdentitySession: () => false,
  });
});

afterEach(() => {
  clearNotices();
  Object.assign(guestAuthDependencies, original);
  clearGuestSessionPerson();
});

it("tells the person what to do when a guest cannot start", () => {
  expect(FRESH_GUEST_SIGN_OUT_MESSAGE).toBe(
    "Sign out of the current account first, then continue as a fresh guest.",
  );
  expect(FRESH_GUEST_STATUS_UNKNOWN_MESSAGE).toBe(
    "Check your connection, then try again.",
  );
});

it("refuses a fresh guest while this device holds an approved Host grant", async () => {
  guestAuthDependencies.hasHostSession = () => true;
  await expect(continueAsGuest()).rejects.toThrow(FRESH_GUEST_SIGN_OUT_MESSAGE);
  expect(createGuest).not.toHaveBeenCalled();
});

it("refuses a fresh guest while a hidden Identity session still authenticates", async () => {
  guestAuthDependencies.hasHiddenIdentitySession = () => true;
  await expect(continueAsGuest()).rejects.toThrow(FRESH_GUEST_SIGN_OUT_MESSAGE);
  await expect(resumeGuestSession()).rejects.toThrow(
    FRESH_GUEST_SIGN_OUT_MESSAGE,
  );
  expect(createGuest).not.toHaveBeenCalled();
});

it("refuses when a Host grant lands while the guest person is minted", async () => {
  mintGuestPerson.mockImplementation(async (validate?: () => void) => {
    guestAuthDependencies.hasHostSession = () => true;
    validate?.();
  });
  await expect(continueAsGuest()).rejects.toThrow(FRESH_GUEST_SIGN_OUT_MESSAGE);
  expect(createGuest).not.toHaveBeenCalled();
});

it("still opens a fresh guest with no account on the device", async () => {
  await continueAsGuest();
  expect(createGuest).toHaveBeenCalledWith({ resume: false });
});

it("names the vault's person with the number taken, and shares no id", async () => {
  mintGuestPerson.mockResolvedValue({ id: "local_minted", name: "guest-1" });
  await continueAsGuest();
  const [options] = createGuest.mock.calls[0] ?? [];
  expect(options.guestPerson.name).toBe("guest-1");
  expect(options.guestPerson.id).toMatch(/^local_[0-9a-f-]{36}$/);
});

it("refuses when a Host grant lands while the guest identity is made", async () => {
  Object.assign(guestAuthDependencies, {
    isRemoteIdentityConfigured: () => true,
    connectFreshProvisional: async () => {
      guestAuthDependencies.hasHostSession = () => true;
      return session("prn_guest");
    },
  });
  await expect(continueAsGuest()).rejects.toThrow(FRESH_GUEST_SIGN_OUT_MESSAGE);
  expect(mintGuestPerson).not.toHaveBeenCalled();
});

it("mints a person only when none survived the reload", async () => {
  await resumeGuestSession();
  expect(mintGuestPerson).toHaveBeenCalledOnce();
  await original.mintGuestPerson();
  await resumeGuestSession();
  expect(mintGuestPerson).toHaveBeenCalledOnce();
  expect(createGuest).toHaveBeenLastCalledWith({ resume: true });
});

it("seeds access for the open vault, and enters even when that fails", async () => {
  const ensureDefaultAccess = vi.fn().mockRejectedValue(new Error("offline"));
  guestAuthDependencies.ensureDefaultAccess = ensureDefaultAccess;
  await expect(continueAsGuest()).resolves.toBeUndefined();
  expect(ensureDefaultAccess).toHaveBeenCalledWith(vaultStore.activeTomb());
});

function session(principalId: string): IdentitySession {
  return {
    principalId,
    accessToken: "tok",
    issuerOrigin: "http://127.0.0.1:18788",
  };
}

describe("attaching an account", () => {
  const connectProvisional = vi.fn();
  const resumeSession = vi.fn();
  const identityJson = vi.fn();

  beforeEach(async () => {
    connectProvisional.mockReset().mockResolvedValue(session("prn_new"));
    resumeSession.mockReset().mockResolvedValue(null);
    identityJson.mockReset().mockResolvedValue({ principalId: "prn_linked" });
    Object.assign(guestAuthDependencies, {
      connectProvisional,
      resumeSession,
      identityJson,
      isRemoteIdentityConfigured: () => true,
      vaultStatus: () => "unlocked",
    });
    resetHistoryBackupMemory();
    await putHistoryAccount({
      id: "acct_1",
      providerId: "github",
      anonToken: "anon",
      claimState: "provisional",
      createdAt: new Date().toISOString(),
    });
  });

  const owner = async () => (await getHistoryAccount("acct_1"))?.principalId;

  it("says when no earlier session was found, so a new identity was made", async () => {
    await expect(linkGuestAccount("id")).resolves.toEqual({
      mintedPrincipal: true,
    });
    resumeSession.mockResolvedValue(session("prn_back"));
    await expect(linkGuestAccount("id")).resolves.toEqual({
      mintedPrincipal: false,
    });
    expect(connectProvisional).toHaveBeenCalledOnce();
  });

  it.each(["unlocked", "empty"] as const)(
    "announces that new identity, and only that, with the vault %s",
    async (status) => {
      guestAuthDependencies.vaultStatus = () => status;
      const announced = () =>
        listNotices().some((notice) => notice.id === "federated.new-identity");
      await expect(adoptFederatedIdentity("id")).resolves.toEqual({
        kind: "linked",
      });
      expect(announced()).toBe(true);
      clearNotices();
      resumeSession.mockResolvedValue(session("prn_back"));
      await adoptFederatedIdentity("id");
      expect(announced()).toBe(false);
      if (status === "empty")
        expect(createGuest).toHaveBeenCalledWith({ resume: true });
    },
  );

  it("hands the guest's history to the principal the answer names", async () => {
    guestAuthDependencies.currentSession = () => session("prn_current");
    await linkGuestAccount("id");
    expect(await owner()).toBe("prn_linked");
  });

  it("hands it to the signed-in principal when the answer is empty", async () => {
    identityJson.mockResolvedValue(undefined);
    guestAuthDependencies.currentSession = () => session("prn_current");
    await linkGuestAccount("id");
    expect(await owner()).toBe("prn_current");
  });

  it("keeps it unclaimed when nobody is named", async () => {
    identityJson.mockResolvedValue(undefined);
    await linkGuestAccount("id");
    expect((await getHistoryAccount("acct_1"))?.claimState).toBe("provisional");
  });

  it("hands it to a local sign-in's own subject, and settles the link", async () => {
    markPendingLink();
    guestAuthDependencies.isRemoteIdentityConfigured = () => false;
    const signedIn = {
      issuer: "https://id.test",
      upstreamId: "test",
      idToken: "id",
      pairwiseSub: "sub_local",
      audience: "opensesame",
      jwksUri: "https://id.test/jwks",
      expiresAt: Date.now() + 60_000,
    };
    // A session that names no subject claims nothing.
    guestAuthDependencies.loadFederationSession = () => ({
      ...signedIn,
      pairwiseSub: "",
    });
    await adoptFederatedIdentity("id");
    expect(pendingLinkMarked()).toBe(false);
    expect(await owner()).toBeUndefined();

    guestAuthDependencies.vaultStatus = () => "empty";
    guestAuthDependencies.loadFederationSession = () => signedIn;
    await expect(adoptFederatedIdentity("id")).resolves.toEqual({
      kind: "local",
    });
    expect(createGuest).toHaveBeenCalledWith({ resume: true });
    expect(await owner()).toBe("sub_local");
  });
});
