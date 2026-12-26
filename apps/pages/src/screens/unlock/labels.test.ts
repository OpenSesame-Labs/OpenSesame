import { describe, expect, it } from "vitest";
import { unlockTitle } from "./labels.js";

describe("unlockTitle", () => {
  it("reads Sign in when identity return opens the sign-in stage", () => {
    expect(
      unlockTitle({
        signIn: false,
        signInStage: true,
        firstRun: true,
        awaitingSecondStep: false,
      }),
    ).toBe("Sign in");
  });
});
