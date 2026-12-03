/**
 * Front door, setup choices, and the no-account road into the vault.
 *
 * Default and Full commit and return. Minimal warns first and commits only
 * on "Use Minimal anyway". Custom opens the capabilities ceremony; Skip all
 * still retires the door onto sign-in.
 */

import { sealLocalOnly } from "./pages-journey.mjs";
import {
  BASE,
  ORIGIN,
  mark,
  visibleClick,
  waitPastSetup,
} from "./verification-checklist-shot.mjs";

const CHOICES = ["Minimal", "Default", "Full", "Custom"];

/** First-visit setup offers sit over the choice row and clip the coach card. */
export async function dismissGateOffers(page) {
  const dismiss = page.getByRole("button", { name: /^Dismiss offer:/ });
  for (let guard = 0; guard < 4; guard += 1) {
    const button = dismiss.first();
    const visible = await button.isVisible().catch(() => false);
    if (!visible) break;
    await button.scrollIntoViewIfNeeded();
    const label = (await button.getAttribute("aria-label")) ?? "Dismiss";
    const clicked = await visibleClick(page, "button", label);
    if (!clicked) {
      await button.dispatchEvent("click");
    }
  }
}

export async function openDoor(page, shot, record, href = `${ORIGIN}${BASE}`) {
  await page.goto(href, { waitUntil: "load" });
  await page
    .getByRole("button", { name: "Set up your own", exact: true })
    .waitFor({ state: "visible", timeout: 60_000 });
  await shot("front-door");
  const skip = await page
    .getByRole("button", { name: "Skip sign-in and continue as guest" })
    .count();
  const guestButton = await page
    .getByRole("button", { name: "Continue as guest", exact: true })
    .count();
  mark(record, "U3-door-skip", skip === 1, `skip buttons: ${skip}`);
  mark(
    record,
    "U3-no-continue-as-guest-on-door",
    guestButton === 0,
    `Continue as guest: ${guestButton}`,
  );
}

export async function captureChoices(page, shot, record) {
  await visibleClick(page, "button", "Set up your own");
  await page
    .getByRole("button", { name: "Minimal", exact: true })
    .waitFor({ timeout: 15_000 });
  const text = await shot("setup-choices");
  let present = 0;
  for (const name of CHOICES) {
    present += await page.getByRole("button", { name, exact: true }).count();
  }
  mark(
    record,
    "U15-choices",
    present === 4 && /Full/.test(text),
    `${present} choices`,
  );
  const reset = await page.getByRole("button", { name: /reset/i }).count();
  await shot("setup-no-reset");
  mark(record, "U2-no-setup-reset", reset === 0, `reset buttons: ${reset}`);
  // Default leads the row (ADR 0221); one arrow lands on Minimal.
  await page.getByRole("button", { name: "Default", exact: true }).focus();
  await page.keyboard.press("ArrowRight");
  const focused = await page.evaluate(
    () => document.activeElement?.getAttribute("aria-label") ?? "",
  );
  await shot("setup-keyboard");
  mark(record, "U1-setup-keyboard", focused === "Minimal", focused);
}

export async function finishCustom(page, shot, record) {
  await page
    .getByRole("tab", { name: "capabilities" })
    .waitFor({ timeout: 20_000 });
  const ceremony = await shot("setup-capabilities");
  mark(
    record,
    "custom-ceremony",
    /Use the minimal configuration/.test(ceremony),
    "capabilities tab",
  );
  const customize = page.getByRole("button", {
    name: /^Customize this installation/,
  });
  const customized = await customize
    .waitFor({ state: "visible", timeout: 8_000 })
    .then(() => true)
    .catch(() => false);
  if (customized) {
    await customize.click();
    const personal = page.getByRole("button", { name: /^Personal/ });
    const personalSeen = await personal
      .waitFor({ state: "visible", timeout: 8_000 })
      .then(() => true)
      .catch(() => false);
    if (personalSeen) await personal.click();
    await shot("setup-custom");
  }
  const skipAll = page.getByRole("button", { name: "Skip all", exact: true });
  const close = page.getByRole("button", { name: "Close", exact: true });
  if (await skipAll.isVisible().catch(() => false)) {
    await skipAll.click();
  } else if (await close.isVisible().catch(() => false)) {
    await close.click();
  }
}

export async function confirmMinimal(page, shot, record) {
  const confirm = page.getByRole("button", { name: "Use Minimal anyway" });
  await confirm.first().waitFor({ state: "visible", timeout: 8_000 });
  const warning = await shot("setup-minimal-warning");
  mark(
    record,
    "minimal-confirm",
    /Use Minimal anyway/.test(warning) && /Advanced/.test(warning),
    "confirm after the warning",
  );
  await dismissGateOffers(page);
  await confirm.first().click();
}

/**
 * Clicks a setup road with a real pointer click; used by capture on main and
 * after walks. The coach dim passes pointer events through, so Playwright
 * actionability holds — and the walk fails if anything actually covers the
 * control.
 */
export async function pickSetupChoice(page, choice, { shot, record } = {}) {
  await dismissGateOffers(page);
  const choiceButton = page.getByRole("button", { name: choice, exact: true });
  await choiceButton.waitFor({ state: "visible", timeout: 15_000 });
  await choiceButton.click();
  const shotFn = shot ?? (async () => "");
  const rec = record ?? { checks: [] };
  if (choice === "Minimal") await confirmMinimal(page, shotFn, rec);
  if (choice === "Custom") await finishCustom(page, shotFn, rec);
  await waitPastSetup(page);
}

export async function applySetupChoice(page, shot, record, choice) {
  await visibleClick(page, "button", choice);
  if (choice === "Minimal") await confirmMinimal(page, shot, record);
  if (choice === "Custom") await finishCustom(page, shot, record);
  const where = await waitPastSetup(page);
  record.landed = where;
  if (where === "sign-in") {
    const text = await shot("sign-in");
    const guest = await page
      .getByRole("button", { name: "Continue as guest", exact: true })
      .count();
    mark(
      record,
      "U3-sign-in",
      guest === 0 && /Use without an account/.test(text),
      "no Continue as guest; local seal remains",
    );
  }
  return where;
}

/** Local seal after setup, or the door's Skip when setup returned there. */
export async function enterVault(page, where) {
  if (where === "app") return "local";
  if (where === "door") {
    await visibleClick(page, "button", "Skip sign-in and continue as guest");
    await page
      .getByRole("button", { name: "Lock vault" })
      .locator("visible=true")
      .first()
      .waitFor({ timeout: 25_000 });
    return "guest";
  }
  await sealLocalOnly(page);
  return "local";
}
