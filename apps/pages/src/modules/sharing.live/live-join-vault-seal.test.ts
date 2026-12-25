import { beforeEach, describe, expect, it, vi } from "vitest";

const removeVault = vi.fn().mockResolvedValue(undefined);
const switchVault = vi.fn().mockResolvedValue(undefined);
const sealNewVault = vi.fn().mockResolvedValue(undefined);
const ensureOwnerPerson = vi.fn();
const offerRecoveryKey = vi.fn();
const startPasskeyCreateHandshake = vi.fn(() => ({
  credential: Promise.resolve(new Uint8Array()),
}));

vi.mock("@opensesame/app-core/lib/vaults.js", () => ({
  removeVault,
  switchVault,
  sealNewVault,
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

beforeEach(() => {
  vi.clearAllMocks();
  ensureOwnerPerson.mockResolvedValue(undefined);
});

describe("sealJoinerVault rollback", () => {
  it("removes a partial tomb when passkey create fails on an empty device", async () => {
    const store = {
      activeTomb: vi
        .fn()
        .mockReturnValueOnce("prior")
        .mockReturnValue("partial"),
      createWithPasskey: vi.fn().mockRejectedValue(new Error("passkey failed")),
    };
    await expect(
      sealJoinerVault({
        store: store as never,
        vaultStatus: "empty",
        cleanedName: "Alex",
      }),
    ).rejects.toThrow("passkey failed");
    expect(sealNewVault).not.toHaveBeenCalled();
    expect(removeVault).toHaveBeenCalledWith("partial");
    expect(switchVault).toHaveBeenCalledWith("prior");
  });

  it("rolls back sealNewVault tomb when passkey create fails on a locked device", async () => {
    const store = {
      activeTomb: vi
        .fn()
        .mockReturnValueOnce("locked-prior")
        .mockReturnValueOnce("new-shell")
        .mockReturnValue("new-shell"),
      createWithPasskey: vi.fn().mockRejectedValue(new Error("passkey failed")),
    };
    await expect(
      sealJoinerVault({
        store: store as never,
        vaultStatus: "locked",
        cleanedName: "Alex",
      }),
    ).rejects.toThrow("passkey failed");
    expect(sealNewVault).toHaveBeenCalledWith("Alex", { shareKey: false });
    expect(removeVault).toHaveBeenCalledWith("new-shell");
    expect(switchVault).toHaveBeenCalledWith("locked-prior");
  });

  it("removes the shell when sealNewVault rejects after switching tomb", async () => {
    const store = {
      activeTomb: vi.fn().mockReturnValue("locked-prior"),
      createWithPasskey: vi.fn(),
    };
    sealNewVault.mockImplementationOnce(async () => {
      store.activeTomb.mockReturnValue("switched-shell");
      throw new Error("seal failed");
    });
    await expect(
      sealJoinerVault({
        store: store as never,
        vaultStatus: "locked",
        cleanedName: "Alex",
      }),
    ).rejects.toThrow("seal failed");
    expect(removeVault).toHaveBeenCalledWith("switched-shell");
    expect(switchVault).toHaveBeenCalledWith("locked-prior");
    expect(store.createWithPasskey).not.toHaveBeenCalled();
  });

  it("removes a shell tomb when ensureOwnerPerson fails after passkey create", async () => {
    const store = {
      activeTomb: vi
        .fn()
        .mockReturnValueOnce("prior")
        .mockReturnValue("new-shell"),
      createWithPasskey: vi.fn().mockResolvedValue(undefined),
    };
    ensureOwnerPerson.mockRejectedValueOnce(new Error("directory failed"));
    await expect(
      sealJoinerVault({
        store: store as never,
        vaultStatus: "empty",
        cleanedName: "Alex",
      }),
    ).rejects.toThrow("directory failed");
    expect(removeVault).toHaveBeenCalledWith("new-shell");
    expect(switchVault).toHaveBeenCalledWith("prior");
    expect(offerRecoveryKey).not.toHaveBeenCalled();
  });

  it("offers the recovery key after the owner record is in place", async () => {
    const store = {
      activeTomb: vi.fn().mockReturnValue("new-shell"),
      createWithPasskey: vi.fn().mockResolvedValue(undefined),
    };
    await sealJoinerVault({
      store: store as never,
      vaultStatus: "empty",
      cleanedName: "Alex",
    });
    expect(ensureOwnerPerson).toHaveBeenCalledWith("new-shell", "Alex");
    expect(offerRecoveryKey).toHaveBeenCalledTimes(1);
    const ownerOrder = ensureOwnerPerson.mock.invocationCallOrder[0];
    const offerOrder = offerRecoveryKey.mock.invocationCallOrder[0];
    expect(ownerOrder).toBeLessThan(offerOrder);
    expect(removeVault).not.toHaveBeenCalled();
  });

  it("switches back when removeVault throws and keeps a switch failure", async () => {
    const store = {
      activeTomb: vi
        .fn()
        .mockReturnValueOnce("prior")
        .mockReturnValue("partial"),
      createWithPasskey: vi.fn().mockRejectedValue(new Error("passkey failed")),
    };
    removeVault.mockRejectedValueOnce(new Error("remove failed"));
    switchVault.mockRejectedValueOnce(new Error("switch failed"));
    await expect(
      sealJoinerVault({
        store: store as never,
        vaultStatus: "empty",
        cleanedName: "Alex",
      }),
    ).rejects.toThrow("passkey failed; switch failed");
    expect(removeVault).toHaveBeenCalledWith("partial");
    expect(switchVault).toHaveBeenCalledWith("prior");
  });

  it("surfaces switchVault failure after removeVault succeeds", async () => {
    const store = {
      activeTomb: vi
        .fn()
        .mockReturnValueOnce("prior")
        .mockReturnValue("partial"),
      createWithPasskey: vi.fn().mockRejectedValue(new Error("passkey failed")),
    };
    switchVault.mockRejectedValueOnce(new Error("switch failed"));
    await expect(
      sealJoinerVault({
        store: store as never,
        vaultStatus: "empty",
        cleanedName: "Alex",
      }),
    ).rejects.toThrow("passkey failed; switch failed");
    expect(removeVault).toHaveBeenCalledWith("partial");
    expect(switchVault).toHaveBeenCalledWith("prior");
  });
});