import type { PasskeyCreateOptions } from "@opensesame/app-core/lib/vault/protection/adapters/webauthn-prf-ceremony.js";
import { PrfCeremonyError } from "@opensesame/app-core/lib/vault/protection/adapters/webauthn-prf-output.js";
import { overlapCast } from "@opensesame/os-domain";
import type { MutableRefObject } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  stepPastUnsupported,
  submitFirstRunUnlock,
} from "./unlock-form-paths.js";

/** A new vault is sealed with a passkey, and nothing else. */
function setup() {
  const store = {
    createWithPasskey: vi.fn(
      async (_signal?: AbortSignal, _options?: PasskeyCreateOptions) => {},
    ),
    recreateWithPasskey: vi.fn(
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
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  /** The passkey path calls credentials.create before the store. */
  function allowCreate(): ReturnType<typeof vi.fn> {
    const create = vi.fn(() => Promise.resolve(null));
    vi.stubGlobal("PublicKeyCredential", class PublicKeyCredential {});
    vi.stubGlobal("navigator", { credentials: { create } });
    return create;
  }

  it("starts credentials.create in the same turn as submit", async () => {
    const order: string[] = [];
    const create = allowCreate();
    create.mockImplementation(() => {
      order.push("credentials.create");
      return Promise.resolve(null);
    });
    const { store, passkeyAbort, setPin } = setup();
    store.createWithPasskey.mockImplementation(async () => {
      order.push("createWithPasskey");
      await Promise.resolve();
      order.push("after-await");
    });
    const pending = submitFirstRunUnlock({
      activeMethod: "passkey",
      store: overlap(store),
      passkeyAbort,
      pin: "",
      confirm: "",
      setPin,
    });
    expect(order).toEqual(["credentials.create", "createWithPasskey"]);
    await pending;
    expect(order).toEqual([
      "credentials.create",
      "createWithPasskey",
      "after-await",
    ]);
  });

  it("seals with a passkey and lets go of the abort handle afterwards", async () => {
    allowCreate();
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
  });

  it("names the kind of authenticator the person chose", async () => {
    allowCreate();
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
    expect(store.createWithPasskey).toHaveBeenCalledWith(
      expect.any(AbortSignal),
      { attachment: "cross-platform" },
      expect.objectContaining({ pending: expect.any(Promise) }),
    );
  });

  it("recreates a legacy password-wrapped vault with a passkey, never a create", async () => {
    allowCreate();
    const { store, passkeyAbort, setPin } = setup();
    await submitFirstRunUnlock({
      activeMethod: "passkey",
      store: overlap(store),
      passkeyAbort,
      pin: "",
      confirm: "",
      setPin,
      legacyPasswordRecreate: true,
    });
    expect(store.recreateWithPasskey).toHaveBeenCalledTimes(1);
    expect(store.recreateWithPasskey).toHaveBeenCalledWith(
      expect.any(AbortSignal),
      { attachment: undefined },
      expect.objectContaining({ pending: expect.any(Promise) }),
    );
    expect(store.createWithPasskey).not.toHaveBeenCalled();
    expect(store.createWithPin).not.toHaveBeenCalled();
  });

  it("aborts the ceremony when a legacy recreate fails", async () => {
    allowCreate();
    const { store, passkeyAbort, setPin } = setup();
    let seen: AbortSignal | undefined;
    store.recreateWithPasskey.mockImplementation(
      async (signal?: AbortSignal) => {
        seen = signal;
        throw new Error("The vault could not be saved.");
      },
    );
    await expect(
      submitFirstRunUnlock({
        activeMethod: "passkey",
        store: overlap(store),
        passkeyAbort,
        pin: "",
        confirm: "",
        setPin,
        legacyPasswordRecreate: true,
      }),
    ).rejects.toThrow("The vault could not be saved.");
    expect(seen?.aborted).toBe(true);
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
      ).rejects.toThrow("Choose a passkey for this vault.");
      expect(store.createWithPasskey).not.toHaveBeenCalled();
      expect(store.createWithPin).not.toHaveBeenCalled();
    },
  );
});

/** The form hands over the whole store; these two verbs are all this path reads. */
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

  it("offers the other authenticator when a security key cannot seal", () => {
    const onSealUnsupported = vi.fn();
    expect(
      stepPastUnsupported(
        {
          firstRun: true,
          activeMethod: "passkey",
          attachment: "cross-platform",
          onSealUnsupported,
        },
        unsupported,
      ),
    ).toBe(true);
    expect(onSealUnsupported).toHaveBeenCalledWith("cross-platform");
  });

  it("offers a security key when a legacy recreate cannot seal on this device", () => {
    const onSealUnsupported = vi.fn();
    expect(
      stepPastUnsupported(
        {
          firstRun: false,
          legacyPasswordRecreate: true,
          activeMethod: "passkey",
          attachment: "platform",
          onSealUnsupported,
        },
        unsupported,
      ),
    ).toBe(true);
    expect(onSealUnsupported).toHaveBeenCalledWith("platform");
  });

  it("reports instead of stepping past when the recreate already destroyed the vault", () => {
    const onSealUnsupported = vi.fn();
    expect(
      stepPastUnsupported(
        {
          firstRun: false,
          legacyPasswordRecreate: true,
          activeMethod: "passkey",
          attachment: "platform",
          onSealUnsupported,
          vaultDestroyed: true,
        },
        unsupported,
      ),
    ).toBe(false);
    expect(onSealUnsupported).not.toHaveBeenCalled();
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
