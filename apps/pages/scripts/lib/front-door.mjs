// The front door's roads, for the browser walks (ADR 0150 §1): a device with
// no vault offers "Set up your own" and "Join a session", with the guest road
// in the corner. Sign-in — and its "Use without an account" —
// comes once setup has been answered or skipped.

/** The door's one guest road: Continue as guest. */
export function doorGuest(page) {
  return page.getByRole("button", {
    name: "Skip sign-in and continue as guest",
  });
}

/**
 * Retire the door the way a person who wants sign-in does: Set up your own,
 * then Skip all, which lands on the sign-in screen. A no-op where the door
 * is not showing.
 */
export async function passTheDoor(page) {
  const setUp = page.getByRole("button", { name: "Set up your own" });
  const signIn = page.getByRole("heading", { level: 1, name: "Sign in" });
  // A newly opened page can reach network idle before React paints the door.
  await setUp.or(signIn).first().waitFor({ state: "visible", timeout: 15000 });
  if ((await setUp.count()) === 0) return;
  await setUp.click();
  await page.getByRole("button", { name: "Skip all" }).click();
  await page
    .getByRole("heading", { level: 1, name: "Sign in" })
    .waitFor({ timeout: 15000 });
}

/**
 * Continue as guest with a tap, and wait until the lock's reveal has let the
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
