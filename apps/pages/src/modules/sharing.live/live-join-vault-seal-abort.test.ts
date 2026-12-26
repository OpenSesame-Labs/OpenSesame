import { type Mock, beforeEach, describe, expect, it, vi } from "vitest";

const ensureOwnerPerson = vi.fn();
const offerRecoveryKey = vi.fn();
const startPasskeyCreateHandshake = vi.fn(() => ({
  credential: Promise.resolve(new Uint8Array()),
}));

vi.mock("@opensesame/app-core/lib/vaults.js", () => ({
  removeVault: vi.fn(),
  switchVault: vi.fn(),
  sealNewVault: vi.fn(),
}));
vi.mock("@opensesame/app-core/lib/local-directory-bootstrap.js", () => ({
  ensureOwnerPerson,
}));
vi.mock("@opensesame/app-core/lib/vault/pending-import.js", () => ({
  offerRecoveryKey,
}));
vi.mock("@opensesame/app-core/lib/vault/unlock-methods.js", () => ({
  startPasskeyCreateHandshake,
}));

const { sealJoinerVault } = await import("./live-join-vault-seal.js");
const { sealNewVault } = await import("@opensesame/app-core/lib/vaults.js");
const sealNewVaultMock = sealNewVault as Mock;

beforeEach(() => {
  vi.clearAllMocks();
  ensureOwnerPerson.mockResolvedValue(undefined);
});

function person() {
  return vi.fn().mockReturnValue("personal");
}

describe("an aborted joiner seal", () => {
  it("does not finish, offer recovery, or resolve as success", async () => {
    const early = new AbortController();
    early.abort();
    await expect(
      sealJoinerVault({
        store: {
          activeTomb: person(),
          createWithPasskey: vi.fn(),
        } as never,
        vaultStatus: "unlocked",
        cleanedName: "Alex",
        signal: early.signal,
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(ensureOwnerPerson).not.toHaveBeenCalled();
    expect(offerRecoveryKey).not.toHaveBeenCalled();

    const mid = new AbortController();
    const destroy = vi.fn().mockResolvedValue(undefined);
    await expect(
      sealJoinerVault({
        store: {
          activeTomb: person(),
          createWithPasskey: vi.fn(async () => {
            mid.abort();
          }),
          destroy,
        } as never,
        vaultStatus: "empty",
        cleanedName: "Alex",
        signal: mid.signal,
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(ensureOwnerPerson).not.toHaveBeenCalled();
    expect(offerRecoveryKey).not.toHaveBeenCalled();
    expect(destroy).toHaveBeenCalledOnce();

    const late = new AbortController();
    const kept = vi.fn();
    ensureOwnerPerson.mockImplementationOnce(async () => {
      late.abort();
    });
    await expect(
      sealJoinerVault({
        store: {
          activeTomb: person(),
          createWithPasskey: vi.fn().mockResolvedValue(undefined),
          destroy: kept,
        } as never,
        vaultStatus: "empty",
        cleanedName: "Alex",
        signal: late.signal,
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(offerRecoveryKey).not.toHaveBeenCalled();
    expect(kept).not.toHaveBeenCalled();
  });

  it("does not seal a locked vault after the ceremony is aborted", async () => {
    const already = new AbortController();
    already.abort();
    const create = vi.fn();
    await expect(
      sealJoinerVault({
        store: {
          activeTomb: person(),
          createWithPasskey: create,
        } as never,
        vaultStatus: "locked",
        cleanedName: "Alex",
        signal: already.signal,
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(sealNewVaultMock).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
    expect(ensureOwnerPerson).not.toHaveBeenCalled();
    expect(offerRecoveryKey).not.toHaveBeenCalled();

    const during = new AbortController();
    sealNewVaultMock.mockImplementationOnce(async () => {
      during.abort();
    });
    const later = vi.fn();
    await expect(
      sealJoinerVault({
        store: {
          activeTomb: person(),
          createWithPasskey: later,
        } as never,
        vaultStatus: "locked",
        cleanedName: "Alex",
        signal: during.signal,
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(sealNewVaultMock).toHaveBeenCalledOnce();
    expect(later).not.toHaveBeenCalled();
    expect(ensureOwnerPerson).not.toHaveBeenCalled();
    expect(offerRecoveryKey).not.toHaveBeenCalled();
  });
});
