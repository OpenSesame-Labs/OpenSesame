/** @vitest-environment jsdom */
// Save, print, later, and escape live in the door suite and are not copied
// here: `screens/door/CreateVaultForm.test.tsx`.
import { describe, expect, it } from "vitest";
import { RecoveryKeyOffer, recoveryKeyFile } from "./RecoveryKeyOffer.js";

describe("RecoveryKeyOffer", () => {
  it("names the key in the file the sheet downloads", () => {
    const file = recoveryKeyFile("AAAA-BBBB");
    expect(typeof RecoveryKeyOffer).toBe("function");
    expect(file).toContain("OpenSesame recovery key");
    expect(file).toContain("AAAA-BBBB");
    expect(file).toContain("Anyone who has it can open your vault.");
  });
});
