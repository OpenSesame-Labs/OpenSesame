import { closeWithZoomCheck } from "./tutorial-interact.mjs";
import {
  enterPepperRecovery,
  pepperRecoveryOrdinal,
  recoveryPasswordOrdinal,
  trimmedPasswordOrdinal,
} from "./tutorial-password-walk.mjs";

const COPIED_MESSAGE = "Copied.";

function keepPepper() {
  return (
    process.env.TUTORIALS_PEPPER_OFF !== "1" &&
    (process.env.TUTORIALS_PEPPER_ON === "1" ||
      Boolean(process.env.TUTORIALS_PEPPER_POSITION) ||
      process.env.TUTORIALS_PEPPER_AFTER_GENERATE === "1")
  );
}

/**
 * Ordinals for the password half of the first-vault walk. `first` is the
 * vault.create step.
 *
 * With `TUTORIALS_RECOVERY` unset the trimmed walk is unchanged: generate
 * shares the password beat, and save and copy come from
 * `trimmedPasswordOrdinal`. `generation` stays on that password beat.
 * `recoverEmptyGeneration` and `revisitPepper` call `step` on it before
 * `item.editor.save`; the old save alias satisfied save early. `detail` is
 * the pepper-recovery sentinel, past copy, so an `item.edit` wait does not
 * satisfy copy.
 *
 * With `TUTORIALS_RECOVERY=1`, password-options and pepper are inserted
 * before password, `editor.generate-password` is its own beat, and save and
 * copy follow. Those ordinals come from `recoveryPasswordOrdinal`.
 * `generation` is that generate beat, distinct from save. `detail` is past
 * `copy` so `item.edit` recovery does not satisfy copy.
 */
export function passwordWalkOrdinals(first) {
  if (process.env.TUTORIALS_RECOVERY === "1") {
    return {
      passwordOptions: recoveryPasswordOrdinal(first, "passwordOptions"),
      pepper: recoveryPasswordOrdinal(first, "pepper"),
      optionsBack: recoveryPasswordOrdinal(first, "optionsBack"),
      password: recoveryPasswordOrdinal(first, "password"),
      generate: recoveryPasswordOrdinal(first, "generate"),
      save: recoveryPasswordOrdinal(first, "save"),
      copy: recoveryPasswordOrdinal(first, "copy"),
      generation: recoveryPasswordOrdinal(first, "generation"),
      detail: recoveryPasswordOrdinal(first, "detail"),
    };
  }
  return {
    passwordOptions: trimmedPasswordOrdinal(first, "password"),
    pepper: trimmedPasswordOrdinal(first, "password"),
    optionsBack: trimmedPasswordOrdinal(first, "username"),
    password: trimmedPasswordOrdinal(first, "password"),
    generate: trimmedPasswordOrdinal(first, "password"),
    save: trimmedPasswordOrdinal(first, "save"),
    copy: trimmedPasswordOrdinal(first, "copy"),
    generation: trimmedPasswordOrdinal(first, "password"),
    detail: pepperRecoveryOrdinal(first),
  };
}

export async function preparePepperStep(page, step, check, first, label) {
  const steps = passwordWalkOrdinals(first);
  await step("editor.pepper-options", steps.pepper);
  if (process.env.TUTORIALS_PEPPER_BACK !== "1") return;
  const options = page
    .getByRole("button", { name: "Password options" })
    .first();
  await options.click();
  const waiting = page.locator(
    '.coach[data-coach-target="editor.pepper-options"][data-coach-degraded="true"]',
  );
  await waiting.waitFor({ timeout: 15000 });
  await options.click();
  await step("editor.pepper-options", steps.pepper);
  check(
    await page.getByLabel("Include pepper").isChecked(),
    `${label}: closing options does not change the pepper choice`,
  );
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await step("editor.password-options", steps.optionsBack);
  const next = page.locator(".coach__btn--go");
  check(
    (await next.getAttribute("aria-disabled")) !== "true",
    `${label}: Back recognizes that password options are already open`,
  );
  check(
    (await page.locator(".coach__text").innerText()).includes(
      "Password options are open. Select Next.",
    ),
    `${label}: Back describes the open options`,
  );
  await next.click();
  await step("editor.pepper-options", steps.pepper);
}

export async function choosePepper(page, check, label, phone) {
  const pepper = page.getByLabel("Include pepper");
  const pepperLabel = page
    .getByText("Include pepper", { exact: true })
    .locator("..");
  check(await pepper.isChecked(), `${label}: pepper stays on by default`);
  if (phone) {
    const bounds = await pepperLabel.boundingBox();
    check(
      Boolean(bounds && bounds.width >= 44 && bounds.height >= 44),
      `${label}: the entire pepper label is a 44px touch target`,
    );
  }
  if (!keepPepper()) {
    if (phone) await pepperLabel.tap();
    else await pepperLabel.click();
    check(
      !(await pepper.isChecked()),
      `${label}: pepper is off for the walkthrough`,
    );
  }
  if (process.env.TUTORIALS_PEPPER_POSITION) {
    await page
      .getByRole("textbox", { name: "Pepper goes", exact: true })
      .fill(
        process.env.TUTORIALS_PEPPER_POSITION === "empty"
          ? "0:"
          : process.env.TUTORIALS_PEPPER_POSITION,
      );
  }
  await page.locator(".coach__btn--go").click();
}

export async function revisitPepper(page, step, check, first, label) {
  const back = page.getByRole("button", { name: "Back", exact: true });
  const next = page.locator(".coach__btn--go");
  const pepper = page.getByLabel("Include pepper");
  const enabled = keepPepper();
  const position = page.getByRole("textbox", {
    name: "Pepper goes",
    exact: true,
  });
  const steps = passwordWalkOrdinals(first);
  await back.click();
  await step("editor.pepper-options", steps.pepper);
  check(
    (await pepper.isChecked()) === enabled,
    `${label}: Back keeps the pepper choice`,
  );
  check(
    (await next.getAttribute("aria-disabled")) !== "true",
    `${label}: either pepper choice allows Next`,
  );
  const previousPosition = enabled ? await position.inputValue() : "";
  await pepper.click();
  await step("editor.pepper-options", steps.pepper);
  check(
    (await pepper.isChecked()) !== enabled,
    `${label}: changing pepper does not advance`,
  );
  await pepper.click();
  check(
    (await pepper.isChecked()) === enabled,
    `${label}: pepper choice can be restored`,
  );
  if (enabled) await position.fill(previousPosition);
  await next.click();
  // Next from pepper returns to the password beat. Generate is the beat
  // after that, so click through before the caller waits on it. An empty
  // pepper position retargets generate onto pepper; leave that to
  // recoverEmptyGeneration.
  await step("item.editor.password", steps.password);
  if (process.env.TUTORIALS_PEPPER_POSITION === "empty") return;
  await page
    .getByRole("button", { name: "Generate another password" })
    .first()
    .click();
  await step("editor.generate-password", steps.generation);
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
  const at = passwordWalkOrdinals(first).generation;
  await generate.click();
  const recovery = await step("editor.pepper-options", at);
  check(
    recovery.text.includes("Set the pepper position to end") &&
      (await page
        .getByRole("img", { name: /Set the pepper position to end/ })
        .isVisible()),
    `${label}: an empty pepper slice explains how to recover`,
  );
  await captureTutorialState(page, "pepper-generation-recovery");
  const position = page.getByRole("textbox", {
    name: "Pepper goes",
    exact: true,
  });
  await position.click();
  await position.fill("end");
  await step("editor.generate-password", at);
}

/**
 * Coach ordinals for the empty-pepper waits inside `recoverEmptyPepper`.
 *
 * With `TUTORIALS_RECOVERY=1`, pepper and save coaches use the
 * pepper-recovery sentinel, not forward-walk indices and not the generate
 * beat `generatePassword` already consumed. `item.edit` stays on `detail`
 * (past copy). With recovery unset, every wait stays on that same sentinel.
 */
export function emptyPepperRecoveryOrdinals(first) {
  const sentinel = pepperRecoveryOrdinal(first);
  const editOrdinal =
    process.env.TUTORIALS_RECOVERY === "1"
      ? passwordWalkOrdinals(first).detail
      : sentinel;
  return {
    editOrdinal,
    pepperOrdinal: sentinel,
    saveOrdinal: sentinel,
  };
}

/** A changed slice must not make the tutorial claim an empty copy. */
export async function recoverEmptyPepper(page, step, check, first, label) {
  if (process.env.TUTORIALS_PEPPER_AFTER_GENERATE !== "1") return;
  await page
    .getByRole("textbox", { name: "Pepper goes", exact: true })
    .fill("0:");
  await page.getByRole("button", { name: "Save item" }).click();
  // Not the trimmed `item.copy-generated` wait. Recovery used to claim that
  // index, so the copy step looked already satisfied. Recovery-mode pepper
  // and save coaches use the pepper-recovery sentinel, not forward-walk
  // indices. `item.edit` stays on `detail` (past copy). With recovery unset,
  // every wait stays on that same sentinel.
  const { editOrdinal, pepperOrdinal, saveOrdinal } =
    emptyPepperRecoveryOrdinals(first);
  await page
    .locator('.coach[data-coach-target="item.edit"]')
    .waitFor({ timeout: 30000 });
  const detail = await step("item.edit", editOrdinal);
  check(
    detail.text.includes("Select Edit") &&
      (await page.getByText(/No generated characters to copy/).isVisible()),
    `${label}: an empty slice offers editing instead of an empty copy`,
  );
  await captureTutorialState(page, "pepper-detail-recovery");
  await page.getByRole("link", { name: "Edit", exact: true }).click();
  const editor = await step("editor.pepper-options", pepperOrdinal);
  check(
    editor.text.includes("Set the pepper position to end"),
    `${label}: the editor explains how to restore a copyable password`,
  );
  await captureTutorialState(page, "pepper-editor-recovery");
  const position = page.getByRole("textbox", {
    name: "Pepper goes",
    exact: true,
  });
  await position.click();
  await position.fill("end");
  const save = await step("item.editor.save", saveOrdinal);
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
  pepperRecovery = enterPepperRecovery(),
  copyStep = process.env.TUTORIALS_RECOVERY === "1"
    ? passwordWalkOrdinals(first).copy
    : trimmedPasswordOrdinal(first, "copy"),
) {
  // enterPepperRecovery() is true only for the empty-slice repair
  // (`TUTORIALS_PEPPER_AFTER_GENERATE=1`), which is when this reaches
  // `recoverEmptyPepper`. Forward pepper beats stay on their own ordinals.
  // Recovery copy uses the shifted ordinal; the trimmed walk stays on
  // trimmedPasswordOrdinal.
  if (pepperRecovery) {
    await recoverEmptyPepper(page, step, check, first, label);
  }
  await page.getByRole("button", { name: "Save item" }).click();
  await step("item.copy-generated", copyStep);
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
    await step("item.copy-generated", copyStep);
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
