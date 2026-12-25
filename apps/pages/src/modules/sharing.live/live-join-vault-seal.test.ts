import { beforeEach, describe, expect, it, vi } from "vitest";

const removeVault = vi.fn().mockResolvedValue(undefined);
const switchVault = vi.fn().mockResolvedValue(undefined);
const sealNewVault = vi.fn().mockResolvedValue(undefined);
const ensureOwnerPerson = vi.fn();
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
  });
});