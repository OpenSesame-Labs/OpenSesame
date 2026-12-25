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

async function finishDefaultSetup(page) {
  const minimal = page.getByRole("button", { name: /^Minimal$/ });
  await minimal.waitFor({ state: "visible", timeout: 30000 });
  await minimal.click();
  const anyway = page.getByRole("button", { name: "Use Minimal anyway", exact: true });
  await anyway.first().waitFor({ state: "visible", timeout: 8000 });
  await anyway.first().click();
  await passkeySealPage(page).waitFor({ state: "visible", timeout: 30000 });
}

/**
 * Reach the passkey seal from the front door. No-op when it is already visible.
 */
export async function openDeviceKeyForm(page) {
  const seal = passkeySealPage(page);
  if ((await seal.count()) > 0) return;
  await doorSetup(page).click();
  await finishDefaultSetup(page);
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
 * From the passkey seal, whose primary action holds the keyboard on arrival,
 * open the vault with a passkey and put off the recovery key offer.
 */
export async function sealByKeyboard(page, tabTo) {
  await openDeviceKeyForm(page);
  const seal = page.getByRole("button", {
    name: "Create vault with passkey",
    exact: true,
  });
  await expect(seal).toBeVisible({ timeout: 30_000 });
  await tabTo(page, seal);
  await page.keyboard.press("Enter");
  const sheet = page.getByRole("dialog", { name: "Save your recovery key" });
  await expect(sheet).toBeVisible({ timeout: 30_000 });
  await expect(sheet.locator(":focus")).toHaveCount(1);
  await tabTo(page, sheet.getByRole("button", { name: "Remind me later" }));
  await page.keyboard.press("Enter");
  await expect(sheet).toHaveCount(0);
}

/** Turn the sign-in features on, then add Google on setup's Identity tab. */
export async function addGoogleInSetup(page) {
  await doorSetup(page).click();
  await page.getByRole("button", { name: "Custom", exact: true }).click();
  await page.getByRole("tab", { name: "identity", exact: true }).click();
  await page.getByRole("button", { name: /through Shoo/ }).click();
  await page.getByRole("button", { name: "Finish setup" }).click();
  await passkeySealPage(page).waitFor({ timeout: 20000 });
}