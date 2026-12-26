// The first screen of a device with no vault, for the browser walks (ADR
// 0232): the front door, then a passkey seal after setup is answered.

import { expect } from "@playwright/test";

/** The passkey seal heading once setup has been answered. */
export function passkeySealPage(page) {
  return page.getByRole("heading", { level: 1, name: "Use a passkey" });
}

/** @deprecated use passkeySealPage — kept for scripts that still import createPage. */
export function createPage(page) {
  return passkeySealPage(page);
}

/** The door's one guest road. */
export function doorGuest(page) {
  return page.getByRole("button", {
    name: "Try it without saving",
    exact: true,
  });
}

/** The road that opens setup before there is a vault. */
export function doorSetup(page) {
  return page.getByRole("button", {
    name: "Set up your own",
    exact: true,
  });
}

/** First-visit offers sit over the roads and would take the click. */
export async function dismissGateOffers(page) {
  const dismiss = page.getByRole("button", { name: /^Dismiss offer:/ });
  for (let guard = 0; guard < 4; guard += 1) {
    if (
      !(await dismiss
        .first()
        .isVisible()
        .catch(() => false))
    )
      break;
    await dismiss.first().click();
  }
}

async function finishDefaultSetup(page) {
  await dismissGateOffers(page);
  const lead = page.getByRole("button", { name: "Default", exact: true });
  await lead.waitFor({ state: "visible", timeout: 30000 });
  await lead.click();
  await passkeySealPage(page).waitFor({ state: "visible", timeout: 30000 });
}

/** Loopback dev host: accept the passkey host heal before the seal enables. */
export async function acceptLoopbackPasskeyHost(page) {
  const proceed = page.getByRole("button", {
    name: "Continue on localhost",
    exact: true,
  });
  if (await proceed.isVisible().catch(() => false)) await proceed.click();
}

/**
 * Reach the passkey seal from the front door. No-op when it is already visible.
 */
export async function openDeviceKeyForm(page) {
  const leave = doorSetup(page);
  const seal = passkeySealPage(page);
  // A newly opened page can reach network idle before React paints the door
  // or the seal. Wait until one of them is visible before branching.
  // `isVisible()` throws in strict mode when the seal matches more than one
  // node; catching that as false clicks "Set up your own" while "Use a
  // passkey" is still unpainted. `count()` does not throw.
  await leave.or(seal).first().waitFor({ state: "visible", timeout: 30000 });
  if ((await seal.count()) > 0) {
    await acceptLoopbackPasskeyHost(page);
    return;
  }
  await dismissGateOffers(page);
  await leave.click();
  await finishDefaultSetup(page);
  await acceptLoopbackPasskeyHost(page);
}

/** A new vault asks about its recovery key first; put that off. */
export async function remindMeLater(page) {
  const sheet = page.getByRole("dialog", { name: "Save your recovery key" });
  await sheet.waitFor({ timeout: 20000 });
  await sheet.getByRole("button", { name: "Remind me later" }).click();
  await sheet.waitFor({ state: "detached", timeout: 10000 });
}

/**
 * Take the guest road with a tap, and wait until the lock's reveal has let the
 * gate go. Until then its off-screen controls are still in the page, and a
 * measurement would file them under the vault.
 */
export async function tapIntoGuestVault(page) {
  await doorGuest(page).tap();
  await page.locator(".vault").first().waitFor({ timeout: 30_000 });
  await page
    .locator(".unlock, .setup")
    .first()
    .waitFor({ state: "detached", timeout: 15_000 });
  await page.waitForTimeout(1100);
}

/**
 * The "Use a passkey" heading can show while "Create vault with passkey" is
 * still disabled on loopback. Accept the host check, then wait until the
 * button enables. The other passkey seal flows wait the same way.
 */
async function waitForPasskeySealEnabled(page) {
  const seal = page.getByRole("button", {
    name: "Create vault with passkey",
    exact: true,
  });
  await expect(seal).toBeVisible({ timeout: 30_000 });
  const enabledBy = Date.now() + 30_000;
  while (Date.now() < enabledBy) {
    await acceptLoopbackPasskeyHost(page);
    if (await seal.isEnabled().catch(() => false)) break;
    await page.waitForTimeout(250);
  }
  await expect(seal).toBeEnabled({ timeout: 30_000 });
  return seal;
}

/**
 * From the passkey seal, whose primary action holds the keyboard on arrival,
 * open the vault with a passkey and put off the recovery key offer.
 */
export async function sealByKeyboard(page, tabTo) {
  await openDeviceKeyForm(page);
  const seal = await waitForPasskeySealEnabled(page);
  await tabTo(page, seal);
  await page.keyboard.press("Enter");
  const sheet = page.getByRole("dialog", { name: "Save your recovery key" });
  await expect(sheet).toBeVisible({ timeout: 30_000 });
  await expect(sheet.locator(":focus")).toHaveCount(1);
  await tabTo(page, sheet.getByRole("button", { name: "Remind me later" }));
  await page.keyboard.press("Enter");
  await expect(sheet).toHaveCount(0);
}

/** Opens Custom setup, enables operator identity providers, adds Shoo, reaches passkey seal. */
export async function addGoogleInSetup(page) {
  await dismissGateOffers(page);
  await doorSetup(page).click();
  await page
    .locator(".capset__roads")
    .getByRole("button", { name: "Custom", exact: true })
    .first()
    .click();
  await page
    .getByRole("tab", { name: "capabilities" })
    .waitFor({ state: "visible", timeout: 20_000 });
  await page
    .getByRole("button", { name: /Customize this installation/ })
    .click();
  await page
    .locator(".purpose")
    .getByRole("button", { name: /^Custom/ })
    .first()
    .click();
  const federation = page
    .locator(".capcard__pick", { hasText: "Operator identity providers" })
    .first();
  await federation.waitFor({ state: "visible", timeout: 15_000 });
  if ((await federation.getAttribute("aria-pressed")) !== "true") {
    await federation.click();
  }
  await page.getByRole("button", { name: /Save on this device/ }).click();
  const alternatives = page.locator(".caprev__conflict .preset__opt");
  for (let guard = 0; guard < 12; guard += 1) {
    if ((await alternatives.count()) === 0) break;
    await alternatives.first().click();
    await page.waitForTimeout(300);
  }
  if ((await alternatives.count()) > 0) {
    throw new Error("capability review conflict did not resolve");
  }
  const apply = page.getByTestId("capability-apply");
  if ((await apply.count()) > 0 && !(await apply.isDisabled())) {
    await apply.click();
  }
  await page
    .getByRole("tab", { name: "identity", exact: true })
    .waitFor({ state: "visible", timeout: 30_000 });
  await page.getByRole("tab", { name: "identity", exact: true }).click();
  await page.getByRole("button", { name: /through Shoo/ }).click();
  await page.getByRole("button", { name: "Finish setup" }).click();
  await passkeySealPage(page).waitFor({ timeout: 20_000 });
  await waitForPasskeySealEnabled(page);
}
