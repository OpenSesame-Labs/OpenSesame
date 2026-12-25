/** Walk the first-vault tutorial by doing what it asks, including the copy. */

import { unlink } from "node:fs/promises";
import { expect } from "@playwright/test";
import { createPage, remindMeLater } from "./front-door.mjs";
import { checkZoomViewport } from "./tutorial-interact.mjs";
import { checkKeyboardViewport } from "./tutorial-keyboard-viewport.mjs";
import { checkLateSealScroll } from "./tutorial-late-seal-scroll.mjs";
import {
  checkTutorialNextBlocked,
  tutorialStepChecker,
} from "./tutorial-measure.mjs";
import { readShellHandoff } from "./tutorial-page.mjs";
import {
  enterPepperRecovery,
  trimmedPasswordOrdinal,
} from "./tutorial-password-walk.mjs";
import {
  choosePepper,
  passwordWalkOrdinals,
  preparePepperStep,
  recoverEmptyGeneration,
  revisitPepper,
  saveAndCopyPassword,
} from "./tutorial-pepper.mjs";
import { readStep, startTutorial } from "./tutorial-walk.mjs";

/** The create page's steps, then the shell's: a password made and copied. */
const CREATE_STEPS = 3;
const TOTAL_STEPS = 10;
const PASSWORD = "copper lantern meadow";

export async function runFirstVaultPass({ newPage, width, ...options }) {
  const { page, context } = await newPage(width);
  const shot = `${options.out}/${width}-first-vault-failure.png`;
  try {
    await firstVaultPass({ page, context, width, ...options });
    if (options.keepShots && options.out) await unlink(shot).catch(() => {});
  } catch (error) {
    if (options.keepShots)
      await page.screenshot({ path: shot }).catch(() => {});
    options.check(
      false,
      `first vault: walking threw — ${String(error.message).split("\n").slice(0, 4).join(" ")}`,
    );
  } finally {
    await context.close();
  }
}

async function firstVaultPass({
  page,
  context,
  origin,
  base,
  check,
  phone,
  out,
  width,
  keepShots,
}) {
  // Tours start themselves for a person; `navigator.webdriver` turns that off.
  await context.addInitScript(() =>
    Object.defineProperty(navigator, "webdriver", { get: () => false }),
  );
  await context.grantPermissions(["clipboard-read", "clipboard-write"], {
    origin,
  });
  await page.goto(`${origin}${base}`, { waitUntil: "networkidle" });
  await createPage(page).waitFor({ timeout: 30000 });
  const label = "first vault";
  await askForTheTour(page, check, label);
  const step = tutorialStepChecker(
    page,
    check,
    phone,
    TOTAL_STEPS,
    label,
    readStep,
    { out, width, keepShots },
  );
  await createVault(page, step, check, phone, label);
  await makePassword(page, step, check, phone, label);
}

/**
 * The create page is short enough to need no tour, so none starts over it
 * (ADR 0232). A person who asks for one gets it, may leave it with Escape,
 * and may ask again.
 */
async function askForTheTour(page, check, label) {
  const uninvited = await page
    .locator(".coach")
    .waitFor({ timeout: 4_000 })
    .then(
      () => true,
      () => false,
    );
  check(!uninvited, `${label}: no walkthrough starts over the create page`);
  await startTutorial(page, "gate.front-door");
  await page.locator(".coach").waitFor({ timeout: 15_000 });
  await page.keyboard.press("Escape");
  await page.locator(".coach").waitFor({ state: "detached", timeout: 5_000 });
  await startTutorial(page, "gate.front-door");
}

async function createVault(page, step, check, phone, label) {
  const next = page.locator(".coach__btn--go");
  const password = page.getByLabel("Password", { exact: true });
  const again = page.getByLabel("Type it again", { exact: true });
  await step("unlock.create-password", 1);
  if (phone && page.viewportSize().width <= 390)
    await checkZoomViewport(page, check);
  await password.fill(PASSWORD);
  if (phone && process.env.TUTORIALS_KEYBOARD_VIEWPORT === "1")
    await checkKeyboardViewport(page, check, label, {
      fieldLabel: "Password",
      target: "unlock.create-password",
      shot: "password-keyboard",
    });
  await next.click();
  await step("unlock.create-confirm", 2);
  await again.fill(PASSWORD);
  if (phone && process.env.TUTORIALS_KEYBOARD_VIEWPORT === "1")
    await checkKeyboardViewport(page, check, label, {
      fieldLabel: "Type it again",
      target: "unlock.create-confirm",
      shot: "confirm-keyboard",
    });
  await next.click();
  await step("unlock.create", CREATE_STEPS);
  if (phone && page.viewportSize().width <= 320)
    await checkLateSealScroll(page, step, check);
  // An action step's Next is aria-disabled: a person can still press it, and
  // the card ignores the press.
  await checkTutorialNextBlocked(page, check, next, "unlock.create");
  await page.getByRole("button", { name: "Create my vault" }).click();
  await remindMeLater(page);
}

async function makePassword(page, step, check, phone, label) {
  const { first, total, target } = await readShellHandoff(page, check, label);
  if (target === "settings.account-pack") {
    await step("settings.account-pack", first, total);
    await page.getByRole("switch", { name: "Account", exact: true }).click();
  } else {
    await step("", first, total);
    await page.locator(".coach__btn--go").click();
  }
  const pathStep = (target, number) => step(target, number, total);
  await passwordSteps(page, pathStep, check, first + 1, label, phone);
}

async function passwordSteps(page, step, check, first, label, phone) {
  await openNewAccount(page, step, check, first, label, phone);
  await enterUsername(page, step, check, first, label, phone);
  // Trimmed walk stays on name, username, password, save, copy. Recovery
  // opens password options and pepper only when TUTORIALS_RECOVERY=1, on
  // recovery ordinals that stay clear of those beats. Pepper-after-generate
  // is not a beat of this walk.
  if (process.env.TUTORIALS_RECOVERY === "1")
    await configurePassword(page, step, check, first, label, phone);
  const generated = await generatePassword(page, step, check, first, label);
  const copyStep =
    process.env.TUTORIALS_RECOVERY === "1"
      ? passwordWalkOrdinals(first).copy
      : trimmedPasswordOrdinal(first, "copy");
  await saveAndCopyPassword(
    page,
    step,
    check,
    first,
    label,
    generated,
    enterPepperRecovery(),
    copyStep,
  );
}

async function openNewAccount(page, step, check, first, label, phone) {
  await step("vault.create", trimmedPasswordOrdinal(first, "create"));
  await page.locator(".coach__btn--go").focus();
  await page.keyboard.press("ArrowRight");
  check(
    (await page.locator('.coach[data-coach-target="vault.create"]').count()) ===
      1,
    `${label}: Next cannot skip creating the item`,
  );
  await page
    .locator('[data-guide-targets~="vault.create"]:visible')
    .first()
    .click();
  await step("item.editor.name", trimmedPasswordOrdinal(first, "name"));
  const nameField = page.getByLabel("Name", { exact: true });
  // The name control is the label-associated input getByLabel resolves, which
  // may have no aria-label of its own. Wait until that element is focused.
  await expect(nameField).toBeFocused({ timeout: 5_000 });
  check(
    await nameField.evaluate((field) => document.activeElement === field),
    `${label}: name field is focused without an extra tap`,
  );
  await checkTutorialNextBlocked(
    page,
    check,
    page.locator(".coach__btn--go"),
    "item.editor.name",
  );
  check(
    await page.locator(".coach__btn").filter({ hasText: "Back" }).isDisabled(),
    `${label}: Back cannot leave an unsaved editor`,
  );
  if (phone && process.env.TUTORIALS_KEYBOARD_VIEWPORT === "1")
    await checkKeyboardViewport(page, check, label);
  await nameField.fill("Tutorial example");
}

async function enterUsername(page, step, check, first, label, phone) {
  await page.locator(".coach__btn--go").click();
  await step("item.editor.username", trimmedPasswordOrdinal(first, "username"));
  if (phone && process.env.TUTORIALS_KEYBOARD_VIEWPORT === "1")
    await checkKeyboardViewport(page, check, label, {
      fieldLabel: "Username / ID",
      target: "item.editor.username",
      shot: "username-keyboard",
    });
  await page
    .getByLabel("Username / ID", { exact: true })
    .fill("me@example.com");
  // Trimmed walk: advance to the password beat. Recovery opens password options
  // before password via `configurePassword` instead of this Next click.
  if (process.env.TUTORIALS_RECOVERY !== "1") {
    await page.locator(".coach__btn--go").click();
  }
}

/** Legacy pepper/options recovery checks; not part of the default beginner walk. */
async function configurePassword(page, step, check, first, label, phone) {
  const steps = passwordWalkOrdinals(first);
  await page.getByRole("button", { name: "Password options" }).first().click();
  await step("editor.password-options", steps.passwordOptions);
  check(
    (await page.locator(".coach__btn--go").getAttribute("aria-disabled")) !==
      "true",
    `${label}: options opened early are recognized`,
  );
  check(
    (await page.locator(".coach__text").innerText()).includes(
      "Password options are open. Select Next.",
    ),
    `${label}: instructions acknowledge open password options`,
  );
  await page.locator(".coach__btn--go").click();
  await preparePepperStep(page, step, check, first, label);
  await choosePepper(page, check, label, phone);
  await page.locator(".coach__btn--go").click();
}

async function generatePassword(page, step, check, first, label) {
  const recovery = process.env.TUTORIALS_RECOVERY === "1";
  const steps = passwordWalkOrdinals(first);
  // Typing or Generate completes this step. Generate is not its own index
  // on the trimmed walk; recovery gives it a shifted beat of its own.
  const passwordStep = recovery
    ? steps.password
    : trimmedPasswordOrdinal(first, "password");
  const saveStep = recovery
    ? steps.save
    : trimmedPasswordOrdinal(first, "save");
  const generate = page
    .getByRole("button", { name: "Generate another password" })
    .first();
  await step("item.editor.password", passwordStep);
  if (process.env.TUTORIALS_GENERATION_FAILURE === "1") {
    await page.getByLabel("Password generator").selectOption("rules");
    for (const option of await page
      .locator(".gen__checks input[type=checkbox]")
      .all()) {
      await option.uncheck();
    }
    await generate.click();
    if (recovery) await step("editor.generate-password", steps.generate);
    else
      await step(
        "item.editor.password",
        trimmedPasswordOrdinal(first, "password"),
      );
    const [errorBox, buttonBox] = await Promise.all([
      page
        .getByRole("img", { name: /Could not generate a password/ })
        .boundingBox(),
      generate.boundingBox(),
    ]);
    check(
      Boolean(
        errorBox && buttonBox && errorBox.x >= buttonBox.x + buttonBox.width,
      ),
      `${label}: generation failure stays clear of the retry button`,
    );
    await page.getByLabel("Capital letters", { exact: true }).check();
  }
  if (process.env.TUTORIALS_PEPPER_BACK === "1") {
    await revisitPepper(page, step, check, first, label);
  } else if (recovery && process.env.TUTORIALS_GENERATION_FAILURE !== "1") {
    await generate.click();
    await step("editor.generate-password", steps.generate);
  }
  await recoverEmptyGeneration(page, step, check, first, label, generate);
  const password = page.getByLabel("Password", { exact: true }).first();
  const before = await password.inputValue();
  await generate.click();
  // Plain recovery already asserted generate above; pepper-back skipped that
  // path and needs the coach once before save after this regeneration click.
  if (recovery && process.env.TUTORIALS_PEPPER_BACK === "1") {
    await step("editor.generate-password", steps.generate);
    const go = page.locator(".coach__btn--go");
    if (
      (await go.getAttribute("aria-disabled")) !== "true" &&
      (await go.isVisible())
    ) {
      await go.click();
    }
  }
  await step("item.editor.save", saveStep);
  const generated = await password.inputValue();
  check(
    generated.length > 0 && generated !== before,
    `${label}: a new password was generated`,
  );
  return generated;
}

/** Walk the empty-vault offer through the same password journey. */
export async function firstItemPass({
  page,
  context,
  origin,
  check,
  phone,
  out,
  width,
  keepShots,
}) {
  await context.grantPermissions(["clipboard-read", "clipboard-write"], {
    origin,
  });
  if (process.env.TUTORIALS_FILTERED_FIRST_ITEM === "1") {
    // Set the existing list's route without a reload, which would lock its vault.
    await page.evaluate(() => {
      const url = new URL(window.location.href);
      url.search = "?f=note";
      window.history.pushState({}, "", url);
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    await page.waitForURL(/\?f=note/);
  }
  await startTutorial(page, "vault.item.first");
  const step = tutorialStepChecker(
    page,
    check,
    phone,
    7,
    "first item",
    readStep,
    { out, width, keepShots },
  );
  await step("", 1);
  await page.locator(".coach__btn--go").click();
  await passwordSteps(page, step, check, 2, "first item", phone);
}

/** A separate vault keeps this action-based walk from changing other tours. */
export async function walkFirstItem(entries, options) {
  if (!entries.some((entry) => entry.id === "vault.item.first")) return;
  const { width, phone, sealedShell, guarded, origin, check, out, keepShots } =
    options;
  const isolated = await sealedShell(width);
  try {
    await guarded(isolated.page, "first-item", () =>
      firstItemPass({
        ...isolated,
        origin,
        check,
        phone,
        out,
        width,
        keepShots,
      }),
    );
  } finally {
    await isolated.context.close();
  }
}
