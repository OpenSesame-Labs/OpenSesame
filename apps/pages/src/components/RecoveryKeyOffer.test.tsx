/** @vitest-environment jsdom */
// The recovery key sheet suite lives on the door module:
// `screens/door/CreateVaultForm.test.tsx`.
import { describe, expect, it } from "vitest";
import { GoToMyVault } from "../screens/door/CreateVaultForm.js";

describe("RecoveryKeyOffer", () => {
  it("points the recovery key sheet suite at the door module", () => {
    expect(typeof GoToMyVault).toBe("function");
  });
});
