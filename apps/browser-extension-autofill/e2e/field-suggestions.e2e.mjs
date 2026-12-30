import assert from "node:assert/strict";
import { it } from "node:test";
import { openLogin } from "./harness/pages.mjs";
import { everythingShown, openPopup, pressFill } from "./harness/popup.mjs";
import { startReady } from "./harness/ready.mjs";

it("shows one compatible unscoped entry and fills only the requested field", async () => {
  const session = await startReady({
    entries: () => [
      { name: "Unscoped login", login: "example", secret: "test-password" },
      { name: "Shopping", fields: { cc_number: "4111111111111111" } },
      { name: "Authenticator", fields: { one_time_code: "012345" } },
    ],
  });
  try {
    for (const [autocomplete, reference, expected] of [
      ["current-password", "Unscoped login", "test-password"],
      ["cc-number", "Shopping", "4111111111111111"],
      ["one-time-code", "Authenticator", "012345"],
    ]) {
      const page = await openLogin(session, "/plain");
      const input = page.locator("#pass");
      await input.evaluate((node, hint) => {
        if (hint !== "current-password") node.type = "text";
        node.setAttribute("autocomplete", hint);
        node.focus();
      }, autocomplete);
      const popup = await openPopup(session, page);
      assert.deepEqual(
        await popup.evaluate(() =>
          [...document.querySelectorAll("#refs input")].map((el) => el.value),
        ),
        [reference],
      );
      assert.deepEqual(await pressFill(popup), { outcome: "filled" });
      assert.equal(await input.inputValue(), expected);
      assert.equal((await everythingShown(popup)).includes(expected), false);
      await popup.close();
      await page.close();
    }
  } finally {
    await session.close();
  }
});
