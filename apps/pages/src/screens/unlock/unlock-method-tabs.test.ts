import { headerHolding as header } from "@opensesame/app-core/lib/vault/protection/held-wraps.test-support.js";
import { describe, expect, it } from "vitest";
import {
  fallbackUnlockMethod,
  unlockMethodTabs,
} from "./unlock-method-tabs.js";

describe("the tabs a first run seals with (ADR 0180)", () => {
  it("offers only a passkey and never a password or PIN seal", () => {
    expect(
      unlockMethodTabs({ firstRun: true, header: null, passkeyOk: true }),
    ).toEqual(["passkey"]);
  });

  it("draws no seal tab where the browser cannot make a passkey", () => {
    const tabs = unlockMethodTabs({
      firstRun: true,
      header: null,
      passkeyOk: false,
    });
    expect(tabs).toEqual([]);
    // The screen still opens on the passkey gate — its note says why the
    // seal cannot run, and the seal stays disabled. What it must never do
    // is fall back to a password (or PIN) seal on a first run.
    expect(
      fallbackUnlockMethod({
        firstRun: true,
        header: null,
        methods: tabs,
      }),
    ).toBe("passkey");
    expect(
      fallbackUnlockMethod({
        firstRun: true,
        header: null,
        methods: ["passkey"],
      }),
    ).not.toBe("password");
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
        methods: tabs,
      }),
    ).toBe("passkey");
  });
});

describe("the tabs a vault that already exists opens with", () => {
  it("still draws Password for a vault that holds a password wrap", () => {
    const tabs = unlockMethodTabs({
      firstRun: false,
      header: header({ password: true }),
      passkeyOk: true,
    });
    expect(tabs).toEqual(["password"]);
    expect(
      fallbackUnlockMethod({
        firstRun: false,
        header: header({ password: true }),
        methods: tabs,
      }),
    ).toBe("password");
  });

  it("draws exactly the wraps the header holds, a password beside a passkey included", () => {
    expect(
      unlockMethodTabs({
        firstRun: false,
        header: header({ passkey: true, pin: true }),
        passkeyOk: true,
      }),
    ).toEqual(["passkey", "pin"]);
    expect(
      unlockMethodTabs({
        firstRun: false,
        header: header({ passkey: true, password: true }),
        passkeyOk: true,
      }),
    ).toEqual(expect.arrayContaining(["passkey", "password"]));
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
});
