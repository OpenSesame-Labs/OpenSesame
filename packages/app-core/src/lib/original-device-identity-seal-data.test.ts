/** Real bound AES-GCM both directions and accepted original method lifetime; no storage or Root admission claim. */
import {
  mintVaultKey,
  openJson,
  sealJson,
  vaultSealBinding,
} from "@opensesame/vault-core";
import { afterEach, expect, it, vi } from "vitest";
import { captureOriginalDeviceIdentitySealData as captureSeal } from "./original-device-identity-seal-data.js";

function gate() {
  let release = () => {};
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

function hold(method: "encrypt" | "decrypt") {
  const entered = gate();
  const delivery = gate();
  const run = crypto.subtle[method].bind(crypto.subtle);
  vi.spyOn(crypto.subtle, method).mockImplementation(async (...args) => {
    const actual = await run(...args);
    entered.release();
    await delivery.promise;
    return actual;
  });
  return { entered, delivery };
}

function settled<T>(pending: Promise<T>, notify: () => void) {
  return pending.then(notify, notify);
}
afterEach(() => vi.restoreAllMocks());
async function vaultKey() {
  const root = await mintVaultKey();
  root.rawVaultKey.fill(0);
  return root.vaultKey;
}
const sample = () => ({ v: 1, dataB64: "YWJj" });
const binding = vaultSealBinding("personal", "config/device-identity-key");
it("fixed original seals and ordinary VFS seals open each other's exact bound envelope", async () => {
  const key = await vaultKey();
  const original = captureSeal(() => {});
  const payload = sample();
  try {
    const seal = await original.seal(key, payload, binding);
    expect(await openJson(key, seal, binding)).toEqual(payload);
    const ordinary = await sealJson(key, payload, binding);
    expect(await original.open(key, ordinary, binding)).toEqual(payload);
    for (const other of [
      vaultSealBinding("other", "config/device-identity-key"),
      vaultSealBinding("personal", "index"),
    ])
      await expect(original.open(key, ordinary, other)).rejects.toThrow();
  } finally {
    await original.close();
  }
});
it("owns the submitted plaintext before an accepted original AES encryption awaits", async () => {
  const key = await vaultKey();
  const { entered, delivery } = hold("encrypt");
  const original = captureSeal(() => {});
  const payload = sample();
  const pending = original.seal(key, payload, binding);
  const observed = pending.catch(() => undefined);
  try {
    await entered.promise;
    payload.dataB64 = "eHl6";
  } finally {
    delivery.release();
    await observed;
  }
  try {
    const seal = await pending;
    expect(await openJson(key, seal, binding)).toEqual(sample());
  } finally {
    await original.close();
  }
});
it.each(["retire", "method"] as const)(
  "accepted actual AES decrypt drains and refuses original %s replacement",
  async (cut) => {
    const key = await vaultKey();
    const blob = await sealJson(key, sample(), binding);
    const { entered, delivery } = hold("decrypt");
    const controller = new AbortController();
    const original = captureSeal(() => {
      if (controller.signal.aborted)
        throw new Error("Original operation retired.");
    });
    const run = () => original.open(key, blob, binding);
    await expectDrained(original, run, entered, delivery, () => {
      if (cut === "retire") controller.abort();
      else vi.spyOn(crypto.subtle, "encrypt");
    });
  },
);

type Original = { close(): Promise<void> };
async function expectDrained<T>(
  original: Original,
  run: () => Promise<T>,
  entered: ReturnType<typeof gate>,
  delivery: ReturnType<typeof gate>,
  cut: () => void,
) {
  const pending = run();
  const observed = pending.catch(() => undefined);
  let closing: Promise<void> | undefined;
  try {
    await entered.promise;
    cut();
    let closed = false;
    closing = settled(original.close(), () => {
      closed = true;
    });
    await Promise.resolve();
    expect(closed).toBe(false);
  } finally {
    delivery.release();
    await Promise.allSettled([observed, closing]);
    await Promise.allSettled([original.close()]);
  }
  await expect(pending).rejects.toThrow();
  await expect(run()).rejects.toThrow();
}

it.each(["seal", "open"] as const)(
  "full actual AES %s delivery refuses close at its final accepted handoff",
  async (cut) => {
    const key = await vaultKey();
    const blob = await sealJson(key, sample(), binding);
    let completed = false;
    let armed = true;
    let closing: Promise<void> | undefined;
    let decrypted: ArrayBuffer | undefined;
    const method = cut === "seal" ? "encrypt" : "decrypt";
    const run = crypto.subtle[method].bind(crypto.subtle);
    vi.spyOn(crypto.subtle, method).mockImplementation(async (...args) => {
      const actual = await run(...args);
      if (cut === "open") decrypted = actual;
      completed = true;
      return actual;
    });
    const original = captureSeal(() => {
      if (completed && armed) {
        armed = false;
        queueMicrotask(() => {
          closing = original.close();
          void closing.catch(() => undefined);
        });
      }
    });
    const pending =
      cut === "seal"
        ? original.seal(key, sample(), binding)
        : original.open(key, blob, binding);
    try {
      await expect(pending).rejects.toThrow();
      expect(completed).toBe(true);
      expect(closing).toBeDefined();
      if (cut === "open") {
        if (!decrypted)
          throw new Error("Actual AES decryption was not accepted.");
        expect([...new Uint8Array(decrypted)].every((byte) => byte === 0)).toBe(
          true,
        );
      }
    } finally {
      await Promise.allSettled([pending, closing, original.close()]);
    }
  },
);

it("a bound plaintext accessor's reentrant close drains its reserved seal call without invoking randomness", async () => {
  const key = await vaultKey();
  const random = vi.spyOn(crypto, "getRandomValues");
  const original = captureSeal(() => {});
  const payload = sample();
  const onAccess = reentrantClose(original);
  Object.defineProperty(payload, "dataB64", {
    enumerable: true,
    get: () => {
      onAccess.close();
      return "YWJj";
    },
  });
  await onAccess.check(original.seal(key, payload, binding), () =>
    expect(random).not.toHaveBeenCalled(),
  );
});

function reentrantClose(original: Original) {
  let closing: Promise<void> | undefined;
  let finished = false;
  let observedAtClose: boolean | undefined;
  function close() {
    closing ??= settled(original.close(), () => {
      observedAtClose = finished;
    });
  }
  async function check<T>(pending: Promise<T>, verify?: () => void) {
    const observed = settled(pending, () => {
      finished = true;
    });
    try {
      await observed;
      if (!closing)
        throw new Error("Plaintext accessor did not reenter close.");
      await closing;
      expect(observedAtClose).toBe(true);
      verify?.();
      await expect(pending).rejects.toThrow();
    } finally {
      await Promise.allSettled([observed, closing, original.close()]);
    }
  }
  return { close, check };
}
function originalSealMethod(method: "getRandomValues" | "encrypt" | "decrypt") {
  return method === "getRandomValues" ? crypto[method] : crypto.subtle[method];
}
it.each(["getRandomValues", "encrypt", "decrypt"] as const)(
  "native callable binding refuses absent, primitive and forged-bind installed %s slots",
  async (method) => {
    const receiver = method === "getRandomValues" ? crypto : crypto.subtle;
    const descriptor = Object.getOwnPropertyDescriptor(receiver, method);
    const original = originalSealMethod(method);
    const forgedWork = vi.fn();
    const forgedBind = vi.fn(() => forgedWork);
    for (const value of [undefined, null, { bind: forgedBind }]) {
      try {
        // Fault-double only this slot on the genuine installed Crypto receiver.
        Object.defineProperty(receiver, method, {
          configurable: true,
          value,
        });
        expect(() => captureSeal(() => {})).toThrow(TypeError);
        expect(forgedBind).not.toHaveBeenCalled();
        expect(forgedWork).not.toHaveBeenCalled();
      } finally {
        if (descriptor) Object.defineProperty(receiver, method, descriptor);
        else Reflect.deleteProperty(receiver, method);
      }
      expect(originalSealMethod(method)).toBe(original);
    }
    const restored = captureSeal(() => {});
    await restored.close();
  },
);
