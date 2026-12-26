import { beforeEach, describe, expect, it, vi } from "vitest";

const removeVault = vi.fn().mockResolvedValue(undefined);
const switchVault = vi.fn().mockResolvedValue(undefined);
const sealNewVault = vi.fn().mockResolvedValue(undefined);
const ensureOwnerPerson = vi.fn();
const offerRecoveryKey = vi.fn();
const startPasskeyCreateHandshake = vi.fn(
  (_options?: unknown, _signal?: AbortSignal) => ({
    credential: Promise.resolve(new Uint8Array()),
  }),
);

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

  it("destroys an in-place seal when ensureOwnerPerson fails on the same tomb", async () => {
    const destroy = vi.fn().mockResolvedValue(undefined);
    const store = {
      activeTomb: vi.fn().mockReturnValue("personal"),
      createWithPasskey: vi.fn().mockResolvedValue(undefined),
      destroy,
    };
    ensureOwnerPerson.mockRejectedValueOnce(new Error("directory failed"));
    await expect(
      sealJoinerVault({
        store: store as never,
        vaultStatus: "empty",
        cleanedName: "Alex",
      }),
    ).rejects.toThrow("directory failed");
    expect(store.createWithPasskey).toHaveBeenCalledTimes(1);
    expect(ensureOwnerPerson).toHaveBeenCalledWith("personal", "Alex");
    expect(destroy).toHaveBeenCalledTimes(1);
    const created = store.createWithPasskey.mock.invocationCallOrder[0] ?? 0;
    const owner = ensureOwnerPerson.mock.invocationCallOrder[0] ?? 0;
    const undone = destroy.mock.invocationCallOrder[0] ?? 0;
    expect(created).toBeGreaterThan(0);
    expect(created).toBeLessThan(owner);
    expect(owner).toBeLessThan(undone);
    expect(removeVault).not.toHaveBeenCalled();
    expect(switchVault).not.toHaveBeenCalled();
    expect(offerRecoveryKey).not.toHaveBeenCalled();
  });

  it("reports a failed destroy when an in-place seal cannot be undone", async () => {
    const store = {
      activeTomb: vi.fn().mockReturnValue("personal"),
      createWithPasskey: vi.fn().mockResolvedValue(undefined),
      destroy: vi.fn().mockRejectedValue(new Error("destroy failed")),
    };
    ensureOwnerPerson.mockRejectedValueOnce(new Error("directory failed"));
    await expect(
      sealJoinerVault({
        store: store as never,
        vaultStatus: "empty",
        cleanedName: "Alex",
      }),
    ).rejects.toThrow("directory failed; destroy failed");
    expect(removeVault).not.toHaveBeenCalled();
    expect(switchVault).not.toHaveBeenCalled();
    expect(offerRecoveryKey).not.toHaveBeenCalled();
  });

  it("does not remove the prior tomb when passkey create fails in place", async () => {
    const lock = vi.fn();
    const store = {
      activeTomb: vi.fn().mockReturnValue("personal"),
      createWithPasskey: vi.fn().mockRejectedValue(new Error("passkey failed")),
      lock,
    };
    await expect(
      sealJoinerVault({
        store: store as never,
        vaultStatus: "empty",
        cleanedName: "Alex",
      }),
    ).rejects.toThrow("passkey failed");
    expect(lock).not.toHaveBeenCalled();
    expect(removeVault).not.toHaveBeenCalled();
    expect(switchVault).not.toHaveBeenCalled();
  });

  it("starts the passkey handshake before sealNewVault resolves", async () => {
    const signal = new AbortController().signal;
    let handshakeCallsWhenSealRuns = 0;
    const store = {
      activeTomb: vi.fn().mockReturnValue("locked-prior"),
      createWithPasskey: vi.fn().mockResolvedValue(undefined),
    };
    sealNewVault.mockImplementationOnce(async () => {
      handshakeCallsWhenSealRuns =
        startPasskeyCreateHandshake.mock.calls.length;
    });
    await sealJoinerVault({
      store: store as never,
      vaultStatus: "locked",
      cleanedName: "Alex",
      signal,
    });
    expect(handshakeCallsWhenSealRuns).toBe(1);
    expect(startPasskeyCreateHandshake).toHaveBeenCalledWith(
      { attachment: "platform" },
      expect.any(AbortSignal),
    );
    const sheet = startPasskeyCreateHandshake.mock.calls[0]?.[1] as
      | AbortSignal
      | undefined;
    expect(sheet).toBeDefined();
    expect(sheet).not.toBe(signal);
    expect(store.createWithPasskey).toHaveBeenCalledWith(
      sheet,
      { attachment: "platform" },
      expect.anything(),
    );
    expect(sheet?.aborted).toBe(false);
    const handshakeOrder =
      startPasskeyCreateHandshake.mock.invocationCallOrder[0];
    const sealOrder = sealNewVault.mock.invocationCallOrder[0];
    expect(handshakeOrder).toBeLessThan(sealOrder);
    expect(removeVault).not.toHaveBeenCalled();
  });

  it("dismisses the passkey sheet when sealNewVault fails without aborting the caller", async () => {
    const parent = new AbortController();
    let sheet: AbortSignal | undefined;
    const credential = Promise.resolve(new Uint8Array());
    const catchSpy = vi.spyOn(credential, "catch");
    startPasskeyCreateHandshake.mockImplementationOnce(
      (_options: unknown, signal: unknown) => {
        sheet = signal as AbortSignal;
        return { credential };
      },
    );
    const store = {
      activeTomb: vi.fn().mockReturnValue("locked-prior"),
      createWithPasskey: vi.fn(),
    };
    sealNewVault.mockRejectedValueOnce(new Error("seal failed"));
    await expect(
      sealJoinerVault({
        store: store as never,
        vaultStatus: "locked",
        cleanedName: "Alex",
        signal: parent.signal,
      }),
    ).rejects.toThrow("seal failed");
    expect(catchSpy).toHaveBeenCalled();
    expect(sheet?.aborted).toBe(true);
    expect(parent.signal.aborted).toBe(false);
    expect(store.createWithPasskey).not.toHaveBeenCalled();
    expect(removeVault).not.toHaveBeenCalled();
  });

  it("dismisses the passkey sheet when createWithPasskey fails", async () => {
    const parent = new AbortController();
    let sheet: AbortSignal | undefined;
    let rejectCredential: (reason?: unknown) => void = () => {};
    const credential = new Promise<Uint8Array<ArrayBuffer>>((_resolve, reject) => {
      rejectCredential = reject;
    });
    const catchSpy = vi.spyOn(credential, "catch");
    startPasskeyCreateHandshake.mockImplementationOnce(
      (_options: unknown, signal: unknown) => {
        const abortSignal = signal as AbortSignal;
        sheet = abortSignal;
        abortSignal.addEventListener("abort", () => {
          rejectCredential(
            new DOMException("The operation was aborted.", "AbortError"),
          );
        });
        return { credential };
      },
    );
    const store = {
      activeTomb: vi.fn().mockReturnValue("personal"),
      createWithPasskey: vi.fn().mockRejectedValue(new Error("passkey failed")),
    };
    await expect(
      sealJoinerVault({
        store: store as never,
        vaultStatus: "empty",
        cleanedName: "Alex",
        signal: parent.signal,
      }),
    ).rejects.toThrow("passkey failed");
    expect(catchSpy).toHaveBeenCalled();
    expect(sheet?.aborted).toBe(true);
    expect(parent.signal.aborted).toBe(false);
    await expect(credential).rejects.toThrow(/aborted/i);
    expect(removeVault).not.toHaveBeenCalled();
    expect(switchVault).not.toHaveBeenCalled();
  });

  it("forwards a caller abort to the passkey sheet", async () => {
    const parent = new AbortController();
    let sheet: AbortSignal | undefined;
    startPasskeyCreateHandshake.mockImplementationOnce(
      (_options: unknown, signal: unknown) => {
        sheet = signal as AbortSignal;
        return { credential: Promise.resolve(new Uint8Array()) };
      },
    );
    const store = {
      activeTomb: vi.fn().mockReturnValue("locked-prior"),
      createWithPasskey: vi.fn(async (signal?: AbortSignal) => {
        if (signal?.aborted) {
          throw new DOMException("The operation was aborted.", "AbortError");
        }
      }),
    };
    sealNewVault.mockImplementationOnce(async () => {
      parent.abort();
      expect(sheet?.aborted).toBe(true);
    });
    await expect(
      sealJoinerVault({
        store: store as never,
        vaultStatus: "locked",
        cleanedName: "Alex",
        signal: parent.signal,
      }),
    ).rejects.toThrow(/aborted/i);
    expect(store.createWithPasskey).toHaveBeenCalledWith(
      sheet,
      { attachment: "platform" },
      expect.anything(),
    );
  });

  it("does not remove a sealed vault when offerRecoveryKey throws", async () => {
    const store = {
      activeTomb: vi
        .fn()
        .mockReturnValueOnce("prior")
        .mockReturnValue("new-shell"),
      createWithPasskey: vi.fn().mockResolvedValue(undefined),
    };
    offerRecoveryKey.mockImplementationOnce(() => {
      throw new Error("offer failed");
    });
    await expect(
      sealJoinerVault({
        store: store as never,
        vaultStatus: "empty",
        cleanedName: "Alex",
      }),
    ).rejects.toThrow("offer failed");
    expect(ensureOwnerPerson).toHaveBeenCalledWith("new-shell", "Alex");
    expect(offerRecoveryKey).toHaveBeenCalledTimes(1);
    expect(removeVault).not.toHaveBeenCalled();
    expect(switchVault).not.toHaveBeenCalled();
  });

  it("records the owner on an unlocked vault without sealing another passkey", async () => {
    const store = {
      activeTomb: vi.fn().mockReturnValue("personal"),
      createWithPasskey: vi.fn(),
    };
    await sealJoinerVault({
      store: store as never,
      vaultStatus: "unlocked",
      cleanedName: "Alex",
    });
    expect(ensureOwnerPerson).toHaveBeenCalledWith("personal", "Alex");
    expect(offerRecoveryKey).toHaveBeenCalledTimes(1);
    expect(store.createWithPasskey).not.toHaveBeenCalled();
    expect(startPasskeyCreateHandshake).not.toHaveBeenCalled();
    expect(sealNewVault).not.toHaveBeenCalled();
  });

  it("does not offer a recovery key when an unlocked repair cannot record the owner", async () => {
    ensureOwnerPerson.mockRejectedValueOnce(new Error("directory failed"));
    const store = {
      activeTomb: vi.fn().mockReturnValue("personal"),
      createWithPasskey: vi.fn(),
    };
    await expect(
      sealJoinerVault({
        store: store as never,
        vaultStatus: "unlocked",
        cleanedName: "Alex",
      }),
    ).rejects.toThrow("directory failed");
    expect(offerRecoveryKey).not.toHaveBeenCalled();
    expect(store.createWithPasskey).not.toHaveBeenCalled();
    expect(startPasskeyCreateHandshake).not.toHaveBeenCalled();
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
