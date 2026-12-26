/**
 * Save the account, then copy the generated password: the last two beats of
 * the trimmed first-password walk. A successful copy completes the
 * walkthrough.
 */

import { closeWithZoomCheck } from "./tutorial-interact.mjs";
import { trimmedPasswordOrdinal } from "./tutorial-password-walk.mjs";

const COPIED_MESSAGE = "Copied.";

async function captureTutorialState(page, name) {
  if (process.env.TUTORIALS_SHOTS !== "1" || !process.env.TUTORIALS_OUT) return;
  const width = page.viewportSize().width;
  await page.screenshot({
    path: `${process.env.TUTORIALS_OUT}/${width}-${name}.png`,
  });
}

export async function saveAndCopyPassword(
  page,
  step,
  check,
  first,
  label,
  generated,
) {
  await page.getByRole("button", { name: "Save item" }).click();
  await step("item.copy-generated", trimmedPasswordOrdinal(first, "copy"));
  check(
    await page.locator(".coach__btn").filter({ hasText: "Back" }).isDisabled(),
    `${label}: Back does not return to the closed editor`,
  );
  await page.locator(".coach__btn--go").focus();
  await page.keyboard.press("ArrowRight");
  check(
    (await page
      .locator('.coach[data-coach-target="item.copy-generated"]')
      .count()) === 1,
    `${label}: Next cannot skip copying the password`,
  );
  await page.locator('[data-guide-targets~="item.copy-generated"]').click();
  // A successful copy takes the walkthrough directly to completion.
  await page.getByText(COPIED_MESSAGE).waitFor({ timeout: 15000 });
  await captureTutorialState(page, "password-copied");
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  check(
    copied === generated,
    `${label}: the copied password is the generated one`,
  );
  await closeWithZoomCheck(page, check);
  await page.waitForTimeout(1600);
  check(
    (await page.locator(".coach").count()) === 0,
    `${label}: finishing does not immediately start another tutorial`,
  );
}
