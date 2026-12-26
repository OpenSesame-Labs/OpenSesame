// The first screen of a device with no vault, for the browser walks (ADR
// 0232): one form that makes a vault from a passkey, and links under it for
// every other start — guest, import, join, choosing features. The door does
// not offer a device-key road. It does not open a password-wrapped create.
// The first-run seal is the passkey on this page, not a PIN.

import { expect } from "@playwright/test";

/** The create page's heading, which is up exactly while the page is. */
export function createPage(page) {
  return page.getByRole("heading", { level: 1, name: "Create your vault" });
}

/** The door's one guest road. */
export function doorGuest(page) {
  return page.getByRole("button", {
    name: "Try it without saving",
    exact: true,
  });
}

/** The link that opens setup before there is a vault. */
export function doorSetup(page) {
  return page.getByRole("button", {
    name: "Choose features first",
    exact: true,
  });
}

/**
 * The create page is already the passkey seal. There is no device-key link
 * to leave it, and the page is not a password wrap.
 */
export async function openDeviceKeyForm(page) {
  const create = createPage(page);
  // A newly opened page can reach network idle before React paints the door.
  await create.waitFor({ state: "visible", timeout: 30000 });
  await expect(
    page.getByRole("button", { name: "Use a passkey instead", exact: true }),
  ).toHaveCount(0);
  await expect(page.getByLabel("Password", { exact: true })).toHaveCount(0);
  await expect(page.getByLabel("Type it again", { exact: true })).toHaveCount(
    0,
  );
  await expect(
    page.getByRole("button", { name: "Use a password instead", exact: true }),
  ).toHaveCount(0);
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

/** Keyboard walk of the passkey-only create door (ADR 0232). */
export async function sealPasskeyByKeyboard(page, tabTo) {
  const { addTutorialAuthenticator } = await import("./auth-flow-passkey.mjs");
  await addTutorialAuthenticator(page.context(), page, true);
  await createPage(page).waitFor({ state: "visible", timeout: 30_000 });
  const door = page.getByRole("button", {
    name: "Create my vault",
    exact: true,
  });
  await tabTo(page, door);
  await page.keyboard.press("Enter");
  await remindMeLater(page);
}

/**
 * Keyboard walk of the passkey-only create door. A PIN tab is not a seal:
 * this never focuses it, never types a PIN, and never presses a PIN button.
 */
export async function sealByKeyboard(page, tabTo, _pin = "48291037") {
  const pinTab = page.getByRole("tab", { name: "PIN", exact: true });
  if ((await pinTab.count()) > 0) {
    throw new Error("A PIN tab cannot seal a passkey-only vault.");
  }
  // No PIN tab is not enough: a visible PIN seal button is still a failure.
  // This never focuses that button and never presses it.
  const pinSeal = page.getByRole("button", {
    name: /^(Create vault|Seal) with PIN$/,
  });
  if ((await pinSeal.count()) > 0) {
    throw new Error("A PIN button cannot seal a passkey-only vault.");
  }
  return sealPasskeyByKeyboard(page, tabTo);
}

/** Turn the sign-in features on, then add Google on setup's Identity tab. */
export async function addGoogleInSetup(page) {
  await doorSetup(page).click();
  await page.getByRole("button", { name: "Full", exact: true }).click();
  await createPage(page).waitFor({ timeout: 20000 });
  await doorSetup(page).click();
  await page.getByRole("button", { name: "Custom", exact: true }).click();
  await page.getByRole("tab", { name: "identity", exact: true }).click();
  await page.getByRole("button", { name: /through Shoo/ }).click();
  await page.getByRole("button", { name: "Finish setup" }).click();
  await createPage(page).waitFor({ timeout: 20000 });
}
