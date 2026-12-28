import { describe, expect, it } from "vitest";
import { headerHolding as header } from "../../lib/vault/protection/held-wraps.test-support.js";
import {
  rotationKeeps,
  rotationLosses,
} from "./vault-key-protection-ceremonies-model.js";

describe("which key a rotation ends on (ADR 0180)", () => {
  it("blocks rotation until a legacy password wrap is removed", () => {
    expect(rotationKeeps(header({ password: true }), true)).toBeNull();
    expect(
      rotationKeeps(header({ password: true, passkey: true }), false),
    ).toBeNull();
  });

  it("re-keys a vault with no password under a new passkey where the browser can make one", () => {
    expect(rotationKeeps(header({ passkey: true }), true)).toBe("passkey");
    expect(rotationKeeps(header({ pin: true }), true)).toBe("passkey");
    expect(rotationKeeps(null, true)).toBe("passkey");
  });

  it("blocks rotation without passkey support", () => {
    expect(rotationKeeps(header({ passkey: true }), false)).toBeNull();
    expect(rotationKeeps(null, false)).toBeNull();
  });
});

describe("what a rotation takes with it", () => {
  const all = header({ password: true, pin: true, passkey: true });

  it("names every wrap but the one it keeps", () => {
    expect(rotationLosses(all)).toHaveLength(2);
  });

  it("does not call the replaced passkey lost when a new passkey takes its place", () => {
    const lostWithPasskey = rotationLosses(
      header({ passkey: true }),
      "passkey",
    );
    expect(lostWithPasskey).toEqual([]);
  });

  it("counts second steps and recovery codes as lost with the old key", () => {
    const withGate = header({ passkey: true, totp: true });
    expect(rotationLosses(withGate)).toContain("Authenticator app");
  });
});
