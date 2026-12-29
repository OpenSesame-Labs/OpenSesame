import { closeWithZoomCheck } from "./tutorial-interact.mjs";
import { tutorialStepChecker } from "./tutorial-measure.mjs";
import { readStep, startTutorial } from "./tutorial-walk.mjs";

const COPIED_MESSAGE =
  "Paste on the website. For “saved part only”, add your secret ending before signing up and every time you sign in.";

/**
 * The first-password walk leaves Password options closed and pepper at its
 * default. A run that sets a pepper position, or empties the generator's
 * rules, opens the options itself, off the walk, so its checks have a panel.
 */
export async function preparePepperPosition(page) {
  const position = process.env.TUTORIALS_PEPPER_POSITION;
  const failure = process.env.TUTORIALS_GENERATION_FAILURE === "1";
  const after = process.env.TUTORIALS_PEPPER_AFTER_GENERATE === "1";
  if (!position && !after && !failure) return;
  await page.getByRole("button", { name: "Password options" }).first().click();
  if (position || after)
    await page.getByLabel("Type part of the password yourself").check();
  if (!position) return;
  await page
    .getByRole("textbox", { name: "Where to type your part", exact: true })
    .fill(position === "empty" ? "0:" : position);
}

async function captureTutorialState(page, name) {
  if (process.env.TUTORIALS_SHOTS !== "1" || !process.env.TUTORIALS_OUT) return;
  const width = page.viewportSize().width;
  await page.screenshot({
    path: `${process.env.TUTORIALS_OUT}/${width}-${name}.png`,
  });
}

export async function recoverEmptyGeneration(
  page,
  step,
  check,
  first,
  label,
  generate,
) {
  if (process.env.TUTORIALS_PEPPER_POSITION !== "empty") return;
  await generate.click();
  const recovery = await step("editor.pepper-options", first + 3);
  check(
    recovery.text.includes("Set the position to end") &&
      (await page
        .getByRole("img", { name: /Set the position to end/ })
        .isVisible()),
    `${label}: an empty pepper slice explains how to recover`,
  );
  await captureTutorialState(page, "pepper-generation-recovery");
  const position = page.getByRole("textbox", {
    name: "Where to type your part",
    exact: true,
  });
  await position.click();
  await position.fill("end");
  await step("item.editor.save", first + 3);
}

/** A changed slice must not make the tutorial claim an empty copy. */
export async function recoverEmptyPepper(page, step, check, first, label) {
  if (process.env.TUTORIALS_PEPPER_AFTER_GENERATE !== "1") return;
  await page.getByRole("button", { name: "Password options" }).first().click();
  await page
    .getByRole("textbox", { name: "Where to type your part", exact: true })
    .fill("0:");
  await page.getByRole("button", { name: "Save item" }).click();
  const detail = await step("item.edit", first + 4);
  check(
    detail.text.includes("Select Edit") &&
      (await page.getByRole("button", { name: "Copy password" }).count()) === 0,
    `${label}: an empty slice offers editing instead of an empty copy`,
  );
  await captureTutorialState(page, "pepper-detail-recovery");
  await page.getByRole("link", { name: "Edit", exact: true }).click();
  const editor = await step("editor.pepper-options", first + 4);
  check(
    editor.text.includes("Set the position to end"),
    `${label}: the editor explains how to restore a copyable password`,
  );
  await captureTutorialState(page, "pepper-editor-recovery");
  const position = page.getByRole("textbox", {
    name: "Where to type your part",
    exact: true,
  });
  await position.click();
  await position.fill("end");
  const save = await step("item.editor.save", first + 4);
  check(
    save.text.includes("Select Save item"),
    `${label}: the corrected password is ready to save`,
  );
}

export async function saveAndCopyPassword(
  page,
  step,
  check,
  first,
  label,
  generated,
) {
  await recoverEmptyPepper(page, step, check, first, label);
  await page.getByRole("button", { name: "Save item" }).click();
  await step("item.copy-generated", first + 4);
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
  const position = process.env.TUTORIALS_PEPPER_POSITION;
  if (position === "3") {
    await page.getByRole("button", { name: "Copy rest of password" }).click();
    await page
      .getByRole("button", { name: "Copied rest of password" })
      .waitFor();
    check(
      (await page
        .locator('.coach[data-coach-target="item.copy-generated"]')
        .count()) === 1,
      `${label}: copying the rest first does not finish the guide`,
    );
    await captureTutorialState(page, "pepper-copy-first");
  }
  await page.locator('[data-guide-targets~="item.copy-generated"]').click();
  let firstPart = "";
  if (position === "3") {
    const rest = page.locator('[data-guide-targets~="item.copy-generated"]');
    await page
      .locator(
        '[data-guide-targets~="item.copy-generated"][aria-label="Copy rest of password"]',
      )
      .waitFor({ state: "visible", timeout: 15000 });
    await step("item.copy-generated", first + 4);
    await captureTutorialState(page, "pepper-copy-rest");
    check(
      (await page
        .locator('.coach[data-coach-target="item.copy-generated"]')
        .count()) === 1,
      `${label}: the guide waits for the remaining part`,
    );
    firstPart = await page.evaluate(() => navigator.clipboard.readText());
    check(
      firstPart === generated.slice(0, 3),
      `${label}: the first part was copied`,
    );
    const origin = new URL(page.url()).origin;
    await page.context().clearPermissions();
    await page.context().grantPermissions(["clipboard-read"], { origin });
    await rest.click();
    await page
      .getByRole("button", { name: "Could not copy rest of password" })
      .waitFor();
    check(
      (await page
        .locator('.coach[data-coach-target="item.copy-generated"]')
        .count()) === 1,
      `${label}: a failed second copy does not finish the guide`,
    );
    await page.context().clearPermissions();
    await page
      .context()
      .grantPermissions(["clipboard-read", "clipboard-write"], { origin });
    await rest.click();
  }
  // A successful copy takes the walkthrough directly to completion.
  await page.getByText(COPIED_MESSAGE).waitFor({ timeout: 15000 });
  await captureTutorialState(page, "password-copied");
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  const pepper = "example-pepper";
  check(
    firstPart + copied === generated &&
      (position !== "3" ||
        `${firstPart}${pepper}${copied}` ===
          `${generated.slice(0, 3)}${pepper}${generated.slice(3)}`),
    `${label}: the copied parts reconstruct the generated password`,
  );
  await closeWithZoomCheck(page, check);
  await page.waitForTimeout(1600);
  check(
    (await page.locator(".coach").count()) === 0,
    `${label}: finishing does not immediately start another tutorial`,
  );
}

/** Password options and pepper, walked by doing what each step asks. */
async function passwordOptionsPass({
  page,
  check,
  phone,
  out,
  width,
  keepShots,
}) {
  const label = "password options";
  await startTutorial(page, "vault.item.password-options");
  const step = tutorialStepChecker(page, check, phone, 5, label, readStep, {
    out,
    width,
    keepShots,
  });
  await step("", 1);
  await page.locator(".coach__btn--go").click();
  await step("vault.create", 2);
  await page
    .locator('[data-guide-targets~="vault.create"]:visible')
    .first()
    .click();
  await step("editor.generate-password", 3);
  await page.locator(".coach__btn--go").click();
  await step("editor.password-options", 4);
  check(
    (await page.locator(".coach__btn--go").getAttribute("aria-disabled")) ===
      "true",
    `${label}: Next cannot skip opening Password options`,
  );
  check(
    await page.locator(".coach__btn").filter({ hasText: "Back" }).isDisabled(),
    `${label}: Back cannot return to the hidden New item`,
  );
  await page
    .locator('[data-guide-targets~="editor.password-options"]:visible')
    .first()
    .click();
  await step("editor.pepper-options", 5);
  check(
    await page.getByLabel("Type part of the password yourself").isChecked(),
    `${label}: pepper stays at its default`,
  );
  await page.locator(".coach__btn--go").click();
  await page.getByRole("button", { name: /^Done/ }).click();
  await page.locator(".coach").waitFor({ state: "detached", timeout: 15000 });
}

/** A separate vault, as the first item's walk has, so no other tour moves. */
export async function walkPasswordOptions(entries, options) {
  if (!entries.some((entry) => entry.id === "vault.item.password-options"))
    return;
  const { width, phone, sealedShell, guarded, check, out, keepShots } = options;
  const isolated = await sealedShell(width);
  try {
    await guarded(isolated.page, "password-options", () =>
      passwordOptionsPass({ ...isolated, check, phone, out, width, keepShots }),
    );
  } finally {
    await isolated.context.close();
  }
}
