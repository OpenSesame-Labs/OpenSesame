import { isFilterAction, pressFilterAction } from "./tutorial-page.mjs";

/**
 * The move a tutorial step waits for, made the way a person makes it.
 *
 * Next is held until the person does what the step asks, so a walk that only
 * presses Next cannot finish. Most steps ask for one press on the lit control;
 * the few that ask for more are named here with what they need.
 */

const go = (page) => page.locator(".coach__btn--go");

const lit = (page, target) =>
  page.locator(`[data-guide-targets~="${target}"]:visible`).first();

/** Whether the step holds Next until the person has done what it asks. */
export const waitsForMove = (info) =>
  Boolean(info && (info.action || info.goAriaDisabled));

async function typeCommand(page, text) {
  const bar = lit(page, "shell.command-bar").getByRole("combobox");
  await bar.fill(text);
  return bar;
}

/** Steps whose move is more than one press on the lit control. */
const MOVES = {
  "settings.auto-lock": async (page) => {
    const choice = lit(page, "settings.auto-lock");
    const held = await choice.inputValue();
    const values = await choice
      .locator("option")
      .evaluateAll((options) => options.map((option) => option.value));
    await choice.selectOption(values.filter((value) => value !== held).at(-1));
  },
  "settings.integrations-list": (page) =>
    page.locator('main a[href*="/connections/"]:visible').first().click(),
  "item.editor.name": (page) =>
    page.getByLabel("Name", { exact: true }).fill("Tutorial example"),
  "item.editor.username": (page) =>
    page.getByLabel("Username / ID", { exact: true }).fill("walker"),
};

/** Steps that light nothing, or that read what is typed in the lit bar. */
const TYPED = {
  "client.command-bar": async (page) =>
    (await typeCommand(page, "go to settings")).press("Enter"),
  "vault.item.find": (page) => typeCommand(page, "/? tutorial"),
  "gate.setup.choose": (page) =>
    page.getByRole("button", { name: "Default" }).click(),
  "vault.item.existing": (page) =>
    page
      .getByLabel("Password", { exact: true })
      .first()
      .fill("an existing password"),
};

/** Gives the lit control the focus, as Tab would, and says whether it took. */
function focusLit(page, target) {
  return page.evaluate((id) => {
    const keys = 'a[href], button, input, select, textarea, [tabindex="0"]';
    const node = [
      ...document.querySelectorAll(`[data-guide-targets~="${id}"]`),
    ].find((found) => found.getClientRects().length > 0);
    const control = node?.matches(keys) ? node : node?.querySelector(keys);
    control?.focus();
    return control !== undefined && document.activeElement === control;
  }, target);
}

async function pressLit(page, { info, byKeyboard, check, label, phone }) {
  if (byKeyboard) {
    check(
      await focusLit(page, info.target),
      `${label}: the lit control can take focus`,
    );
    await page.keyboard.press("Enter");
    return;
  }
  check(
    Boolean(info.probe?.visible),
    `${label}: the lit control can be pressed`,
  );
  if (!info.probe?.visible) return;
  if (phone) await page.touchscreen.tap(info.probe.x, info.probe.y);
  else await page.mouse.click(info.probe.x, info.probe.y);
}

/** Next must not carry the person past a step they have not done. */
async function checkHeld(page, { info, check, label }) {
  check(info.goAriaDisabled, `${label}: Next waits for the person's move`);
  if (!(await go(page).isVisible())) return;
  await go(page).focus();
  await page.keyboard.press("Enter");
  const step = await page.locator(".coach").getAttribute("data-coach-step");
  check(
    step === String(info.step),
    `${label}: Next cannot skip the person's move`,
  );
}

/**
 * Makes the move, then presses Next where the step still wants it: a filled
 * field frees Next, and a pressed control moves the tutorial on by itself.
 */
export async function makeMove(page, options) {
  const { id, info } = options;
  await checkHeld(page, options);
  const tour = id.replace(/ \(.*\)$/, "");
  const typed = info.target && info.target !== "shell.command-bar";
  const move = typed ? MOVES[info.target] : TYPED[tour];
  if (move) await move(page);
  else await pressLit(page, options);
  const answer = await page.waitForFunction(
    (held) => {
      const coach = document.querySelector(".coach");
      if (
        coach?.getAttribute("data-coach-step") !== String(held.step) ||
        coach.getAttribute("data-coach-kind") !== held.kind
      )
        return "moved";
      const next = coach.querySelector(".coach__btn--go");
      return next && next.getAttribute("aria-disabled") !== "true" && "free";
    },
    { step: info.step, kind: info.kind },
    { timeout: 15000 },
  );
  if ((await answer.jsonValue()) === "free") await go(page).click();
}

/** A move can close the screen that drew the tutorial, and the card with it. */
export async function arrivedAt(page, endsAt) {
  if (!endsAt) return false;
  return endsAt(page)
    .first()
    .waitFor({ timeout: 10000 })
    .then(
      () => true,
      () => false,
    );
}

/** What the step before left behind: a closed filter sheet, or a made move. */
export function leftBy(before, phone) {
  const afterFilter = phone && isFilterAction(before);
  return { afterFilter, afterMove: !afterFilter && waitsForMove(before) };
}

/** The keyboard stays where the move put it, so Next is reached by Tab. */
async function tabToNext(page) {
  for (let presses = 0; presses < 120; presses += 1) {
    if (await go(page).evaluate((node) => document.activeElement === node))
      return true;
    await page.keyboard.press("Tab");
  }
  return false;
}

/** Presses Next by mouse or by keyboard, whichever this step is owed. */
export async function pressNext(
  page,
  { id, info, byKeyboard, check, label, phone, afterFilter, afterMove },
) {
  const next = page.locator(".coach__btn--go");
  if (phone && isFilterAction(info)) {
    await pressFilterAction(page, { info, check, label, phone });
    return;
  }
  if (waitsForMove(info)) {
    await makeMove(page, { id, info, byKeyboard, check, label, phone });
    return;
  }
  if (!byKeyboard) {
    await next.click();
    return;
  }
  if (afterFilter)
    check(
      info.backDisabled,
      `${label}: Back cannot return to a closed filter sheet`,
    );
  if (afterMove && !info.focusInCard) {
    check(await tabToNext(page), `${label}: Tab reaches Next after the move`);
  } else if (afterFilter && !info.focusInCard) {
    await next.focus();
    check(
      await next.evaluate((node) => document.activeElement === node),
      `${label}: Next can take focus after choosing a filter`,
    );
  } else {
    check(
      info.focusInCard,
      `${label}: focus is on the card, so Enter reaches Next`,
    );
    if (!info.focusInCard) await next.focus();
  }
  await page.keyboard.press("Enter");
}
