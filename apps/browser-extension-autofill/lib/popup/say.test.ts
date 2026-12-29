import { describe, expect, it } from "vitest";
import { describeOutcome, toneOf } from "./say";

describe("the popup's words for an outcome", () => {
  it("directs approval to the independent local operator channel before retrying", () => {
    expect(describeOutcome("approval_required")).toContain(
      "opensesame daemon fill requests",
    );
    expect(describeOutcome("approval_required")).toContain(
      "opensesame daemon fill authorize",
    );
    expect(describeOutcome("approval_required")).toContain(
      "Reopen this popup and retry Fill",
    );
    expect(toneOf("approval_required")).toBe("warn");
  });
  it("says a password with a pepper slot was filled as far as the slot, and names no secret", () => {
    expect(describeOutcome("pepper_next")).toBe(
      "Filled. Type your part of the password now",
    );
    expect(toneOf("pepper_next")).toBe("ok");
  });

  it("sends an earlier pepper's password to be converted, as a warning", () => {
    expect(describeOutcome("legacy_password")).toBe(
      "Open this login in your vault to update the password",
    );
    expect(toneOf("legacy_password")).toBe("warn");
  });
});
