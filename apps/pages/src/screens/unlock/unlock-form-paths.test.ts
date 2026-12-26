import type { PasskeyCreateOptions } from "@opensesame/app-core/lib/vault/protection/adapters/webauthn-prf-ceremony.js";
import { PrfCeremonyError } from "@opensesame/app-core/lib/vault/protection/adapters/webauthn-prf-output.js";
import type { PasskeyCreateHandshake } from "@opensesame/app-core/lib/vault/unlock-methods.js";
import { overlapCast } from "@opensesame/os-domain";
import type { MutableRefObject } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  stepPastUnsupported,
  submitFirstRunUnlock,
} from "./unlock-form-paths.js";

const { startPasskeyCreateHandshake } = vi.hoisted(() => ({
  startPasskeyCreateHandshake: vi.fn(
    (
      _options?: PasskeyCreateOptions,
      _signal?: AbortSignal,
    ): PasskeyCreateHandshake => ({
      rpId: "localhost",
      prfSalt: new Uint8Array(32),
      userId: new Uint8Array(16),
      credential: Promise.resolve(null),
    }),
  ),
}));

vi.mock("@opensesame/app-core/lib/vault/unlock-methods.js", async () => {
  const actual = await vi.importActual<
    typeof import("@opensesame/app-core/lib/vault/unlock-methods.js")
  >("@opensesame/app-core/lib/vault/unlock-methods.js");
  return { ...actual, startPasskeyCreateHandshake };
});

beforeEach(() => {
  startPasskeyCreateHandshake.mockClear();
  startPasskeyCreateHandshake.mockImplementation(() => ({
    rpId: "localhost",
    prfSalt: new Uint8Array(32),
    userId: new Uint8Array(16),
    credential: Promise.resolve(null),
  }));
});

/** Passkey-only first-run seal (ADR 0180). */
function setup() {
  const store = {
    createWithPasskey: vi.fn(
      async (_signal?: AbortSignal, _options?: PasskeyCreateOptions) => {},
    ),
    createWithPin: vi.fn(async (_pin: string) => {}),
  };
  const passkeyAbort: MutableRefObject<AbortController | null> = {
    current: null,
  };
  const setPin = vi.fn();
  return { store, passkeyAbort, setPin };
}

describe("sealing a new vault from the first-run form", () => {
  it("seals with a passkey and lets go of the abort handle afterwards", async () => {
    const { store, passkeyAbort, setPin } = setup();
    let during: AbortController | null = null;
    store.createWithPasskey.mockImplementation(async () => {
      during = passkeyAbort.current;
    });
    await submitFirstRunUnlock({
      activeMethod: "passkey",
      store: overlap(store),
      passkeyAbort,
      pin: "",
      confirm: "",
      setPin,
    });
    expect(store.createWithPasskey).toHaveBeenCalledTimes(1);
    expect(during).toBeInstanceOf(AbortController);
    expect(passkeyAbort.current).toBeNull();
    expect(store.createWithPin).not.toHaveBeenCalled();
    const handshakeOrder =
      startPasskeyCreateHandshake.mock.invocationCallOrder[0];
    const createOrder = store.createWithPasskey.mock.invocationCallOrder[0];
    expect(handshakeOrder).toBeLessThan(createOrder);
  });

  it("names the kind of authenticator the person chose", async () => {
    const { store, passkeyAbort, setPin } = setup();
    await submitFirstRunUnlock({
      activeMethod: "passkey",
      store: overlap(store),
      passkeyAbort,
      attachment: "cross-platform",
      pin: "",
      confirm: "",
      setPin,
    });
    expect(startPasskeyCreateHandshake).toHaveBeenCalledWith(
      { attachment: "cross-platform" },
      expect.any(AbortSignal),
    );
    const signal = startPasskeyCreateHandshake.mock.calls[0]?.[1];
    const handshake = startPasskeyCreateHandshake.mock.results[0]?.value;
    expect(store.createWithPasskey).toHaveBeenCalledWith(
      signal,
      { attachment: "cross-platform" },
      handshake,
    );
  });

  it("keeps the click-turn controller and passes its signal through create", async () => {
    const { store, passkeyAbort, setPin } = setup();
    const controller = new AbortController();
    const abort = vi.spyOn(controller, "abort");
    passkeyAbort.current = controller;
    const handshake: PasskeyCreateHandshake = {
      rpId: "localhost",
      prfSalt: new Uint8Array(32),
      userId: new Uint8Array(16),
      credential: Promise.resolve(null),
    };
    await submitFirstRunUnlock({
      activeMethod: "passkey",
      store: overlap(store),
      passkeyAbort,
      attachment: "platform",
      passkeyHandshake: handshake,
      pin: "",
      confirm: "",
      setPin,
    });
    expect(abort).not.toHaveBeenCalled();
    expect(controller.signal.aborted).toBe(false);
    expect(startPasskeyCreateHandshake).not.toHaveBeenCalled();
    expect(store.createWithPasskey).toHaveBeenCalledWith(
      controller.signal,
      { attachment: "platform" },
      handshake,
    );
    expect(passkeyAbort.current).toBeNull();
  });

  it("aborts the click-turn controller only after create fails", async () => {
    const { store, passkeyAbort, setPin } = setup();
    const controller = new AbortController();
    const abort = vi.spyOn(controller, "abort");
    passkeyAbort.current = controller;
    let rejectCredential: (reason?: unknown) => void = () => {};
    const credential = new Promise<Credential | null>((_, reject) => {
      rejectCredential = reject;
    });
    controller.signal.addEventListener("abort", () => {
      rejectCredential(
        new DOMException("The operation was aborted.", "AbortError"),
      );
    });
    const catchSpy = vi.spyOn(credential, "catch");
    const handshake: PasskeyCreateHandshake = {
      rpId: "localhost",
      prfSalt: new Uint8Array(32),
      userId: new Uint8Array(16),
      credential,
    };
    store.createWithPasskey.mockImplementation(async (signal?: AbortSignal) => {
      expect(signal).toBe(controller.signal);
      expect(controller.signal.aborted).toBe(false);
      expect(abort).not.toHaveBeenCalled();
      throw new Error("storage quota exceeded");
    });
    await expect(
      submitFirstRunUnlock({
        activeMethod: "passkey",
        store: overlap(store),
        passkeyAbort,
        attachment: "platform",
        passkeyHandshake: handshake,
        pin: "",
        confirm: "",
        setPin,
      }),
    ).rejects.toThrow("storage quota exceeded");
    expect(catchSpy).toHaveBeenCalled();
    expect(controller.signal.aborted).toBe(true);
    expect(passkeyAbort.current).toBeNull();
    await expect(credential).rejects.toThrow(/aborted/i);
  });

  it("uses a handshake the caller already started", async () => {
    const { store, passkeyAbort, setPin } = setup();
    const handshake: PasskeyCreateHandshake = {
      rpId: "localhost",
      prfSalt: new Uint8Array(32),
      userId: new Uint8Array(16),
      credential: Promise.resolve(null),
    };
    await submitFirstRunUnlock({
      activeMethod: "passkey",
      store: overlap(store),
      passkeyAbort,
      attachment: "platform",
      passkeyHandshake: handshake,
      pin: "",
      confirm: "",
      setPin,
    });
    expect(startPasskeyCreateHandshake).not.toHaveBeenCalled();
    expect(store.createWithPasskey).toHaveBeenCalledWith(
      expect.any(AbortSignal),
      { attachment: "platform" },
      handshake,
    );
    expect(passkeyAbort.current).toBeNull();
  });

  it("aborts the handshake and drops the handle when sealing fails", async () => {
    const { store, passkeyAbort, setPin } = setup();
    let signal: AbortSignal | undefined;
    store.createWithPasskey.mockImplementation(async (next?: AbortSignal) => {
      signal = next;
      throw new Error("storage quota exceeded");
    });
    await expect(
      submitFirstRunUnlock({
        activeMethod: "passkey",
        store: overlap(store),
        passkeyAbort,
        attachment: "platform",
        pin: "",
        confirm: "",
        setPin,
      }),
    ).rejects.toThrow("storage quota exceeded");
    expect(signal?.aborted).toBe(true);
    expect(passkeyAbort.current).toBeNull();
  });

  it("drops the abort handle when the handshake cannot start", async () => {
    const { store, passkeyAbort, setPin } = setup();
    startPasskeyCreateHandshake.mockImplementationOnce(() => {
      throw new Error("This browser cannot create a passkey.");
    });
    await expect(
      submitFirstRunUnlock({
        activeMethod: "passkey",
        store: overlap(store),
        passkeyAbort,
        pin: "",
        confirm: "",
        setPin,
      }),
    ).rejects.toThrow("This browser cannot create a passkey.");
    expect(store.createWithPasskey).not.toHaveBeenCalled();
    expect(passkeyAbort.current).toBeNull();
  });

  it.each(["pin", "password", "recovery", "age", "agePasskey"] as const)(
    "refuses to seal a new vault with %s",
    async (activeMethod) => {
      const { store, passkeyAbort, setPin } = setup();
      await expect(
        submitFirstRunUnlock({
          activeMethod,
          store: overlap(store),
          passkeyAbort,
          pin: "48291037",
          confirm: "48291037",
          setPin,
        }),
      ).rejects.toThrow("Seal this vault with a passkey.");
      expect(startPasskeyCreateHandshake).not.toHaveBeenCalled();
      expect(store.createWithPasskey).not.toHaveBeenCalled();
      expect(store.createWithPin).not.toHaveBeenCalled();
    },
  );
});

function overlap(
  store: ReturnType<typeof setup>["store"],
): Parameters<typeof submitFirstRunUnlock>[0]["store"] {
  return overlapCast(store);
}

describe("stepping past an authenticator that cannot seal", () => {
  const unsupported = new PrfCeremonyError("prf_missing_output", "x");
  it("moves on, naming the kind that could not, for a first-run passkey seal", () => {
    const onSealUnsupported = vi.fn();
    expect(
      stepPastUnsupported(
        {
          firstRun: true,
          activeMethod: "passkey",
          attachment: "platform",
          onSealUnsupported,
        },
        unsupported,
      ),
    ).toBe(true);
    expect(onSealUnsupported).toHaveBeenCalledWith("platform");
  });

  it("leaves every other failure, and every other form, to be reported", () => {
    const onSealUnsupported = vi.fn();
    const base = {
      firstRun: true,
      activeMethod: "passkey" as const,
      attachment: "platform" as const,
      onSealUnsupported,
    };
    const cancelled = new PrfCeremonyError("canceled", "x");
    expect(stepPastUnsupported(base, cancelled)).toBe(false);
    expect(stepPastUnsupported({ ...base, firstRun: false }, unsupported)).toBe(
      false,
    );
    expect(
      stepPastUnsupported({ ...base, activeMethod: "pin" }, unsupported),
    ).toBe(false);
    expect(onSealUnsupported).not.toHaveBeenCalled();
  });
});
