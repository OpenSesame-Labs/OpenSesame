import { headerHolding as header } from "@opensesame/app-core/lib/vault/protection/held-wraps.test-support.js";
import { describe, expect, it } from "vitest";
import {
  fallbackUnlockMethod,
  passwordWrapOnly,
  resolveActiveUnlockMethod,
  unlockMethodTabs,
} from "./unlock-method-tabs.js";

describe("the tabs a first run seals with (ADR 0180)", () => {
  it("offers only a passkey and never a password or PIN seal", () => {
    expect(
      unlockMethodTabs({ firstRun: true, header: null, passkeyOk: true }),
    ).toEqual(["passkey"]);
  });

  it("keeps the passkey tab where the browser cannot seal, so the list is not empty", () => {
    const tabs = unlockMethodTabs({
      firstRun: true,
      header: null,
      passkeyOk: false,
    });
    expect(tabs).toEqual(["passkey"]);
    expect(
      fallbackUnlockMethod({
        firstRun: true,
        header: null,
        passkeyOk: false,
        methods: tabs,
      }),
    ).toBe("passkey");
    expect(tabs).toContain("passkey");
  });

  it("opens on the passkey when it can be made", () => {
    const tabs = unlockMethodTabs({
      firstRun: true,
      header: null,
      passkeyOk: true,
    });
    expect(
      fallbackUnlockMethod({
        firstRun: true,
        header: null,
        passkeyOk: true,
        methods: tabs,
      }),
    ).toBe("passkey");
  });
});

describe("the tabs a vault that already exists opens with", () => {
  it("draws no password tab for a vault that holds a password wrap", () => {
    const tabs = unlockMethodTabs({
      firstRun: false,
      header: header({ password: true }),
      passkeyOk: true,
    });
    expect(tabs).toEqual([]);
    expect(
      fallbackUnlockMethod({
        firstRun: false,
        header: header({ password: true }),
        passkeyOk: true,
        methods: tabs,
      }),
    ).toBe("passkey");
    expect(
      passwordWrapOnly({
        firstRun: false,
        header: header({ password: true }),
        methods: tabs,
      }),
    ).toBe(true);
  });

  it("counts a recovery key in the header as an opener, not a recreate-only vault", () => {
    const withRecovery = {
      ...header({ password: true }),
      protection: {
        schemaVersion: 1 as const,
        vaultId: "v",
        rootKeyId: "r",
        rootEpoch: 0,
        revision: 1,
        purpose: "human-vault-root" as const,
        records: [
          {
            kind: "recovery-key",
            protectorId: "recovery_a",
            wrap: { ivB64: "aXY=", ctB64: "Y3Q=" },
            fingerprintB64: "ZnA=",
            proofStatus: "verified",
          } as const,
        ],
      },
    };
    // Even with no tabs drawn, a recovery key opens this vault: replacing
    // the wrap would destroy a vault a road here can open.
    expect(
      passwordWrapOnly({
        firstRun: false,
        header: withRecovery,
        methods: [],
      }),
    ).toBe(false);
  });

  it("keeps a recovery or passkey road when a password wrap sits beside it", () => {
    const passkey = unlockMethodTabs({
      firstRun: false,
      header: header({ passkey: true, password: true }),
      passkeyOk: true,
    });
    expect(
      passwordWrapOnly({
        firstRun: false,
        header: header({ passkey: true, password: true }),
        methods: passkey,
      }),
    ).toBe(false);
    expect(
      passwordWrapOnly({
        firstRun: false,
        header: header({ password: true }),
        methods: ["recovery"],
      }),
    ).toBe(false);
  });

  it("keeps the passkey when a PIN record sits beside it, even if this host cannot seal", () => {
    const held = header({ passkey: true, pin: true });
    for (const passkeyOk of [true, false]) {
      const tabs = unlockMethodTabs({
        firstRun: false,
        header: held,
        passkeyOk,
      });
      expect(tabs).toEqual(["passkey"]);
      expect(
        passwordWrapOnly({ firstRun: false, header: held, methods: tabs }),
      ).toBe(false);
      expect(
        fallbackUnlockMethod({
          firstRun: false,
          header: held,
          passkeyOk,
          methods: tabs,
        }),
      ).toBe("passkey");
    }
  });

  it("draws exactly the wraps the header holds, and leaves a password or PIN wrap off", () => {
    expect(
      unlockMethodTabs({
        firstRun: false,
        header: header({ passkey: true, pin: true }),
        passkeyOk: true,
      }),
    ).toEqual(["passkey"]);
    expect(
      unlockMethodTabs({
        firstRun: false,
        header: header({ passkey: true, password: true }),
        passkeyOk: true,
      }),
    ).toEqual(["passkey"]);
  });

  it("offers a passkey recreate when a PIN is the only wrap", () => {
    const tabs = unlockMethodTabs({
      firstRun: false,
      header: header({ pin: true }),
      passkeyOk: true,
    });
    expect(tabs).toEqual([]);
    expect(
      passwordWrapOnly({
        firstRun: false,
        header: header({ pin: true }),
        methods: tabs,
      }),
    ).toBe(true);
  });

  it("draws no Password for a vault that holds none", () => {
    expect(
      unlockMethodTabs({
        firstRun: false,
        header: header({ passkey: true }),
        passkeyOk: true,
      }),
    ).not.toContain("password");
  });

  it("opens a drawn protector tab when password is preferred but passkey is not enrolled", () => {
    const methods = ["recovery"] as const;
    expect(
      resolveActiveUnlockMethod({
        passwordOnly: false,
        pickedMethod: "password",
        methods,
      }),
    ).toBe("recovery");
    expect(
      fallbackUnlockMethod({
        firstRun: false,
        header: header({ password: true }),
        passkeyOk: true,
        methods,
      }),
    ).toBe("recovery");
  });

  it("steers a password-preferred vault toward passkey or another drawn tab", () => {
    const tabs = unlockMethodTabs({
      firstRun: false,
      header: header({ passkey: true, pin: true, password: true }),
      passkeyOk: true,
    });
    expect(tabs).toEqual(["passkey"]);
    expect(
      fallbackUnlockMethod({
        firstRun: false,
        header: header({ passkey: true, pin: true, password: true }),
        passkeyOk: true,
        methods: tabs,
      }),
    ).toBe("passkey");
  });
});
