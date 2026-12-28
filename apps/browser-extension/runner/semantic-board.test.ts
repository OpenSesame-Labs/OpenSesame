import { describe, expect, it } from "vitest";
import { semanticBoard } from "./semantic-board";

const input = (label: string, autocomplete = "new-password") => ({
  label,
  kind: "password",
  autocomplete,
  filled: false,
});
describe("corroborated password semantics", () => {
  it("preserves position, presence, and raw identity", () => {
    const raw = [
      input("Repeat this password"),
      { ...input("Create a password for your account"), filled: true },
    ];
    expect(semanticBoard(raw)).toEqual([
      { label: "Confirm new password", kind: "password", filled: false },
      { label: "New password", kind: "password", filled: true },
    ]);
    expect(raw[0]?.label).toBe("Repeat this password");
  });
  it("does not infer replacement from a hint alone", () => {
    const raw = [
      input("Field 2"),
      input("New account password", ""),
      input("Confirm password", "current-password"),
    ];
    expect(semanticBoard(raw)?.map((c) => c.label)).toEqual(
      raw.map((c) => c.label),
    );
  });
  it.each([
    "Old password",
    "Existing password",
    "Current password",
    "New password verification code",
    "Confirm password and delete",
    "Passkey or password",
    "Repeat password and sign out",
  ])("refuses conflicting evidence in %s", (label) => {
    expect(semanticBoard([input("New password"), input(label)])).toBeNull();
  });
});
