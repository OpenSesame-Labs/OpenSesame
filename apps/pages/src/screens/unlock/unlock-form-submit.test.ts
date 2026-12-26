import * as pendingImport from "@opensesame/app-core/lib/vault/pending-import.js";
import type {
  PasskeyCreateHandshake,
  PasskeyCreateOptions,
} from "@opensesame/app-core/lib/vault/unlock-methods.js";
import { overlapCast } from "@opensesame/os-domain";
import type { FormEvent, MutableRefObject } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { submitUnlockForm } from "./unlock-form-submit.js";

const { startPasskeyCreateHandshake } = vi.hoisted(() => ({
  startPasskeyCreateHandshake: vi.fn(),
}));

vi.mock("@opensesame/app-core/lib/vault/unlock-methods.js", async () => {
  const actual = await vi.importActual<
    typeof import("@opensesame/app-core/lib/vault/unlock-methods.js")
  >("@opensesame/app-core/lib/vault/unlock-methods.js");
  return { ...actual, startPasskeyCreateHandshake };
});

type Ceremony = {
  handshake: PasskeyCreateHandshake;
  catchSpy: ReturnType<typeof vi.fn>;
  signal: AbortSignal | undefined;
};

function ceremonyOn(signal?: AbortSignal): Ceremony {
  let rejectCredential: (reason?: unknown) => void = () => {};
  const credential = new Promise<Credential | null>((_, reject) => {
    rejectCredential = reject;
  });
  signal?.addEventListener("abort", () => {
    rejectCredential(
      new DOMException("The operation was aborted.", "AbortError"),
    );
  });
  const catchSpy = vi.fn();
  vi.spyOn(credential, "catch").mockImplementation((onRejected) => {
    catchSpy();
    return Promise.prototype.catch.call(credential, onRejected);
  });
  return {
    handshake: {
      rpId: "localhost",
      prfSalt: new Uint8Array(32),
      userId: new Uint8Array(16),
      credential,
    },
    catchSpy,
    signal,
  };
}

let armed: Ceremony | undefined;

beforeEach(() => {
  armed = undefined;
  startPasskeyCreateHandshake.mockReset();
  startPasskeyCreateHandshake.mockImplementation(
    (options: PasskeyCreateOptions, signal?: AbortSignal, rpId?: string) => {
      expect(rpId).toBeUndefined();
      expect(options).toEqual({ attachment: "platform" });
      armed = ceremonyOn(signal);
      return armed.handshake;
    },
  );
});

function input(createWithPasskey: ReturnType<typeof vi.fn>) {
  const passkeyAbort: MutableRefObject<AbortController | null> = {
    current: null,
  };
  const setError = vi.fn();
  const setBusy = vi.fn();
  const store: Parameters<typeof submitUnlockForm>[0]["store"] = overlapCast({
    createWithPasskey,
    createWithPin: vi.fn(),
  });
  return {
    passkeyAbort,
    setError,
    setBusy,
    form: {
      event: { preventDefault() {} } as FormEvent,
      busy: false,
      submitting: { current: false },
      setBusy,
      setError,
      firstRun: true,
      guestKeyless: false,
      awaitingSecondStep: false,
      awaitingPasskeyDuressCode: false,
      setAwaitingPasskeyDuressCode: vi.fn(),
      recoveryMode: false,
      activeMethod: "passkey" as const,
      activeSecondStep: null,
      store,
      passkeyAbort,
      attachment: "platform" as const,
      onSealUnsupported: vi.fn(),
      pin: "",
      confirm: "",
      password: "",
      protectorSecret: "",
      recovery: "",
      totp: "",
      setPin: vi.fn(),
      setConfirm: vi.fn(),
      setPassword: vi.fn(),
      setProtectorSecret: vi.fn(),
      setRecovery: vi.fn(),
      setTotp: vi.fn(),
      pinRef: { current: null },
      passwordRef: { current: null },
      protectorRef: { current: null },
      totpRef: { current: null },
      pendingFocus: { current: null },
    },
  };
}

describe("first-run passkey submit", () => {
  it("finishes the click-turn handshake on the controller that started it", async () => {
    let during: AbortSignal | undefined;
    const createWithPasskey = vi.fn(async (signal?: AbortSignal) => {
      during = signal;
      expect(signal?.aborted).toBe(false);
      throw new Error("storage quota exceeded");
    });
    const { form, setError } = input(createWithPasskey);
    await submitUnlockForm(form);
    expect(startPasskeyCreateHandshake.mock.calls[0]).toHaveLength(2);
    const started = startPasskeyCreateHandshake.mock.calls[0]?.[1] as
      | AbortSignal
      | undefined;
    expect(started).toBeInstanceOf(AbortSignal);
    expect(during).toBe(started);
    expect(createWithPasskey).toHaveBeenCalledWith(
      started,
      { attachment: "platform" },
      startPasskeyCreateHandshake.mock.results[0]?.value,
    );
    expect(started?.aborted).toBe(true);
    expect(form.passkeyAbort.current).toBeNull();
    expect(setError).toHaveBeenCalledWith("storage quota exceeded");
    expect(armed?.catchSpy).toHaveBeenCalled();
    await expect(armed?.handshake.credential).rejects.toThrow(/aborted/i);
  });

  it("sinks the ceremony promise when makeVault fails before create", async () => {
    const createWithPasskey = vi.fn();
    const begin = vi
      .spyOn(pendingImport, "beginMakingVault")
      .mockImplementation(() => {
        throw new Error("features failed");
      });
    const { form, setError, setBusy } = input(createWithPasskey);
    try {
      await submitUnlockForm(form);
    } finally {
      begin.mockRestore();
    }
    expect(createWithPasskey).not.toHaveBeenCalled();
    expect(armed?.signal?.aborted).toBe(true);
    expect(armed?.catchSpy).toHaveBeenCalled();
    expect(form.passkeyAbort.current).toBeNull();
    expect(form.submitting.current).toBe(false);
    expect(setBusy).toHaveBeenCalledWith(false);
    expect(setError).toHaveBeenCalledWith("features failed");
    await Promise.resolve();
  });

  it("releases the seal's abort controller after a successful seal", async () => {
    const createWithPasskey = vi.fn(async () => {});
    const { form, setError } = input(createWithPasskey);
    await submitUnlockForm(form);
    expect(createWithPasskey).toHaveBeenCalledTimes(1);
    expect(armed?.signal?.aborted).toBe(false);
    expect(form.passkeyAbort.current).toBeNull();
    // Only the submit's own initial clear; no failure was reported.
    expect(setError).toHaveBeenCalledTimes(1);
    expect(setError).toHaveBeenCalledWith(null);
  });
});
