import { type VaultHeader, randomBytes } from "@opensesame/vault-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  passkeyUnlockSessionSeams,
  sealNewVaultWithPasskey,
} from "./passkey-unlock-session.js";
import type { PasskeyCeremony } from "./unlock-methods.js";
import { unlockMethodsSeams } from "./unlock-methods.js";

/** Fresh bytes on their own buffer: the ceremony's arrays are `ArrayBuffer`s. */
const bytes = (length: number): Uint8Array<ArrayBuffer> =>
  Uint8Array.from(randomBytes(length));

type Deferred<T> = {
  readonly promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (error: Error) => void;
};

function deferred<T>(): Deferred<T> {
  let resolve: (value: T) => void = () => {};
  let reject: (error: Error) => void = () => {};
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

const settle = () => new Promise<void>((done) => setImmediate(done));

/** A minted key as `mintVaultKey` returns it: a raw key someone could spend. */
type Minted = { rawVaultKey: Uint8Array<ArrayBuffer>; vaultKey: CryptoKey };

function mintedKey(): Minted {
  // SAFETY: a fixture the seal only hands back to persist; no CryptoKey operation runs on it.
  const vaultKey = {} as CryptoKey;
  return { rawVaultKey: bytes(32), vaultKey };
}

function ceremony(): PasskeyCeremony {
  // SAFETY: a fixture; the wrap reads only `rawId` off the credential.
  const credential = { rawId: bytes(16).buffer } as PublicKeyCredential;
  return {
    credential,
    prfOutput: bytes(32).buffer,
    prfSalt: bytes(32),
    userId: bytes(16),
  };
}

type Persist = (
  header: VaultHeader,
  vaultKey: CryptoKey,
  rawVaultKey: Uint8Array,
) => Promise<void>;

const wiped = (key: Uint8Array): boolean => key.every((byte) => byte === 0);

describe("sealNewVaultWithPasskey", () => {
  const originalMint = passkeyUnlockSessionSeams.mintVaultKey;
  const originalCeremony = unlockMethodsSeams.createPasskeyUnlockCeremony;
  let prompt: Deferred<PasskeyCeremony>;

  beforeEach(() => {
    passkeyUnlockSessionSeams.mintVaultKey = vi.fn();
    prompt = deferred();
    // SAFETY: the seam's contract is a function returning a ceremony promise; this fixture returns one.
    const standsIn = vi.fn(() => prompt.promise) as typeof originalCeremony;
    unlockMethodsSeams.createPasskeyUnlockCeremony = standsIn;
  });
  afterEach(() => {
    passkeyUnlockSessionSeams.mintVaultKey = originalMint;
    unlockMethodsSeams.createPasskeyUnlockCeremony = originalCeremony;
  });

  it("persists the minted key under the ceremony's PRF wrap", async () => {
    const key = mintedKey();
    vi.mocked(passkeyUnlockSessionSeams.mintVaultKey).mockResolvedValue(key);
    const persist = vi.fn<Persist>();
    persist.mockResolvedValue(undefined);
    const sealing = sealNewVaultWithPasskey(persist);
    prompt.resolve(ceremony());
    await sealing;
    expect(persist).toHaveBeenCalledOnce();
    const [header, vaultKey, raw] = persist.mock.calls[0] ?? [];
    expect(header?.unlocks?.passkey).toMatchObject({
      credentialIdB64: expect.any(String),
      wrap: expect.anything(),
    });
    expect(vaultKey).toBe(key.vaultKey);
    expect(raw).toBe(key.rawVaultKey);
    expect(wiped(key.rawVaultKey)).toBe(false);
  });

  it("wipes a minted key when the ceremony is refused", async () => {
    const key = mintedKey();
    vi.mocked(passkeyUnlockSessionSeams.mintVaultKey).mockResolvedValue(key);
    const persist = vi.fn<Persist>();
    const sealing = sealNewVaultWithPasskey(persist);
    prompt.reject(new Error("no authenticator"));
    await expect(sealing).rejects.toThrow("no authenticator");
    expect(wiped(key.rawVaultKey)).toBe(true);
    expect(persist).not.toHaveBeenCalled();
  });

  it("does not leave a mint failure unhandled while the prompt is open", async () => {
    const unhandled: Error[] = [];
    const noted = (error: Error): void => {
      unhandled.push(error);
    };
    process.on("unhandledRejection", noted);
    try {
      vi.mocked(passkeyUnlockSessionSeams.mintVaultKey).mockRejectedValue(
        new Error("no entropy"),
      );
      const persist = vi.fn<Persist>();
      const sealing = sealNewVaultWithPasskey(persist);
      await settle();
      expect(unhandled).toEqual([]);
      // The ceremony is still waiting on the person; nothing has settled.
      prompt.resolve(ceremony());
      await expect(sealing).rejects.toThrow("no entropy");
      await settle();
      expect(unhandled).toEqual([]);
      expect(persist).not.toHaveBeenCalled();
    } finally {
      process.off("unhandledRejection", noted);
    }
  });

  it("reports a mint failure over a ceremony that failed too, with that as cause", async () => {
    const noEntropy = new Error("no entropy");
    const refused = new Error("no authenticator");
    vi.mocked(passkeyUnlockSessionSeams.mintVaultKey).mockRejectedValue(
      noEntropy,
    );
    const sealing = sealNewVaultWithPasskey(vi.fn<Persist>());
    prompt.reject(refused);
    const failure = await sealing.catch((error: Error) => error);
    expect(failure).toBe(noEntropy);
    // SAFETY: checked above: the thrown error is this same object, whose cause the seal set.
    expect((noEntropy as Error & { cause?: Error }).cause).toBe(refused);
  });

  it("still reports the mint when the ceremony fails before the mint does", async () => {
    const key = deferred<Minted>();
    vi.mocked(passkeyUnlockSessionSeams.mintVaultKey).mockReturnValue(
      key.promise,
    );
    const refused = new Error("no authenticator");
    const noEntropy = new Error("no entropy");
    const sealing = sealNewVaultWithPasskey(vi.fn<Persist>());
    prompt.reject(refused);
    await settle();
    key.reject(noEntropy);
    const failure = await sealing.catch((error: Error) => error);
    expect(failure).toBe(noEntropy);
    // SAFETY: checked above: the thrown error is this same object, whose cause the seal set.
    expect((noEntropy as Error & { cause?: Error }).cause).toBe(refused);
  });

  it("does not wait for the mint when the seal is cancelled, and wipes it on arrival", async () => {
    const key = deferred<Minted>();
    vi.mocked(passkeyUnlockSessionSeams.mintVaultKey).mockReturnValue(
      key.promise,
    );
    const controller = new AbortController();
    const persist = vi.fn<Persist>();
    const sealing = sealNewVaultWithPasskey(persist, controller.signal);
    prompt.promise.catch(() => undefined);
    let settled = false;
    const outcome = sealing.then(
      () => "sealed",
      (error: Error) => error,
    );
    void outcome.then(() => {
      settled = true;
    });
    controller.abort();
    prompt.reject(new DOMException("The operation was aborted.", "AbortError"));
    const failure = await outcome;
    expect(settled).toBe(true);
    expect(failure).toBeInstanceOf(DOMException);
    // SAFETY: checked by the instanceof assertion on the line above.
    expect((failure as DOMException).name).toBe("AbortError");
    expect(persist).not.toHaveBeenCalled();
    // The mint lands after the seal is gone: wiped, and nothing is rethrown.
    const mintedNow = mintedKey();
    const unhandled: Error[] = [];
    const noted = (error: Error): void => {
      unhandled.push(error);
    };
    process.on("unhandledRejection", noted);
    try {
      key.resolve(mintedNow);
      await settle();
      expect(wiped(mintedNow.rawVaultKey)).toBe(true);
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", noted);
    }
  });
});
