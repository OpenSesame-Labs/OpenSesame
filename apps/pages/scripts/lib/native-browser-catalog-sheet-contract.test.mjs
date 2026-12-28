import { describe, expect, it } from "vitest";

/**
 * Secret fields mount after the Add sheet. The arrival locator can also be
 * stale once React replaces the form, so the key check waits on the live
 * "Connect a model provider" dialog until a password input is attached.
 */
async function waitForModelProviderSheetKeyField(dialog) {
  await dialog.locator('input[type="password"]').first().waitFor({
    state: "attached",
    timeout: 15_000,
  });
}

describe("waitForModelProviderSheetKeyField", () => {
  it("waits for a password input to attach inside the live dialog", async () => {
    const calls = [];
    const dialog = {
      locator(selector) {
        calls.push(["locator", selector]);
        return {
          first() {
            return {
              async waitFor(options) {
                calls.push(["waitFor", options]);
              },
            };
          },
        };
      },
    };
    await waitForModelProviderSheetKeyField(dialog);
    expect(calls).toEqual([
      ["locator", 'input[type="password"]'],
      ["waitFor", { state: "attached", timeout: 15_000 }],
    ]);
  });
});
