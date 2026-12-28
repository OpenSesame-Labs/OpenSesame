import { doorGuest } from "./front-door.mjs";

/** Journey 1: a guest asks for MFA and is walked through the key first. */
export async function guestMfaJourney({
  browser,
  newPage,
  check,
  snap,
  goSecurity,
  setStep,
  PIN,
  ORIGIN,
  BASE,
  text,
}) {
  const { page, context } = await newPage(browser, "guestMfa");
  setStep("1-guest");
  await page.goto(`${ORIGIN}${BASE}`, { waitUntil: "networkidle" });
  await doorGuest(page).click();
  await page.locator(".vault").first().waitFor({ timeout: 30_000 });
  check(/guest-\d+/.test(await text(page)), "guest landed inside the app");
  await goSecurity(page);
  await guestEnrollMfa(page, { check, snap, PIN });
  await guestUnlockAfterMfa(page, { check, snap, PIN });
  setStep("1-guest-reload");
  await guestUnlockAfterReload(page, {
    check,
    snap,
    PIN,
    ORIGIN,
    BASE,
  });
  await context.close();
}

async function guestSetPinKey(page, { check, snap, PIN }) {
  const totpRow = page.locator(".sw--method", { hasText: "Authenticator app" });
  check(
    (await totpRow.getByRole("button", { name: "Add" }).count()) === 1,
    "Add is offered to a guest (not withheld)",
  );
  await totpRow.getByRole("button", { name: "Add" }).click();
  await page.waitForTimeout(500);
  const dialog = page.getByRole("dialog");
  const stepOne = await snap(page, "1-guest-step1-key");
  check(/1 · Key/.test(stepOne), "the rail starts at Key for a keyless vault");
  check(
    /3 · Confirm/.test(stepOne),
    "three steps announced before any is taken",
  );
  check(
    (await dialog
      .getByRole("img", { name: "Scan to add vault MFA" })
      .count()) === 0,
    "no QR code before a key exists",
  );
  await dialog.getByRole("button", { name: "Use a PIN instead" }).click();
  await page.waitForTimeout(300);
  await dialog.getByLabel("PIN", { exact: true }).fill(PIN);
  await dialog.getByLabel("Confirm PIN", { exact: true }).fill(PIN);
  await dialog.getByRole("button", { name: "Set PIN" }).click();
  await dialog.getByRole("img", { name: "Scan to add vault MFA" }).waitFor();
  const stepTwo = await snap(page, "1-guest-step2-scan");
  check(/2 · Scan/.test(stepTwo), "scan follows the key on its own");
  check(
    (await dialog.locator(".steps__seg.is-now .steps__label").textContent()) ===
      "2 · Scan",
    "the rail marks Scan as the current step",
  );
  return { dialog, totpRow };
}

import {
  enterEnrollmentCode,
  expectRefusedOnField,
  readSeed,
} from "./auth-flow-enroll.mjs";
import { totp } from "./totp.mjs";

async function guestEnrollMfa(page, { check, snap, PIN }) {
  const security = await snap(page, "1-guest-security");
  check(
    /Authenticator app/.test(security),
    "authenticator row present for a guest",
  );
  check(
    (await page.locator(".sw--method input").count()) === 0,
    "no row holds an input — the list is read-only state",
  );
  const recoveryRow = page.locator(".sw--method", {
    hasText: "Recovery codes",
  });
  const { dialog, totpRow } = await guestSetPinKey(page, { check, snap, PIN });
  const secret = await readSeed(page, check);
  await dialog.getByRole("button", { name: "I scanned it" }).click();
  await page.waitForTimeout(300);
  await enterEnrollmentCode(page, "000000");
  await page.waitForTimeout(800);
  const refused = await snap(page, "1-guest-wrong-enroll-code");
  await expectRefusedOnField(page, check);
  check(
    /3 · Confirm/.test(refused) && (await dialog.count()) === 1,
    "still in the sheet, on Confirm, after a wrong code",
  );
  await enterEnrollmentCode(page, totp(secret));
  await page.waitForTimeout(1500);
  const on = await snap(page, "1-guest-mfa-on");
  check(/Authenticator on/.test(on), "authenticator on after a matching code");
  check(
    /Recovery codes · shown once/.test(on) &&
      (await dialog.locator(".codes li").count()) === 10,
    "ten recovery codes are handed over once",
  );
  await dialog.getByRole("button", { name: "I saved them" }).click();
  await page.waitForTimeout(500);
  await snap(page, "1-guest-security-after");
  check((await page.getByRole("dialog").count()) === 0, "the sheet closed");
  check(
    (await totpRow.getByRole("button", { name: "Remove" }).count()) === 1 &&
      (await totpRow.getByRole("img", { name: "On" }).count()) === 1,
    "the row reports the authenticator on, with Remove as its one action",
  );
  check(
    (await recoveryRow.getByRole("img", { name: "Made" }).count()) === 1,
    "the Recovery row reports codes",
  );
}

import { finishUnlockSelfSupplied } from "./auth-flow-enroll.mjs";
import { lock } from "./auth-flow-nav.mjs";

async function guestUnlockAfterMfa(page, { check, snap, PIN }) {
  await lock(page);
  const locked = await snap(page, "1-guest-locked");
  check(/^Unlock$/m.test(locked), "lock lands on Unlock");
  check(
    (await page.getByRole("tab", { name: "PIN" }).count()) === 1,
    "the PIN tab is offered",
  );
  check(
    (await page.getByRole("tab", { name: "Password" }).count()) === 0 &&
      (await page.getByRole("tab", { name: "Passkey" }).count()) === 0,
    "no tab for a method that was never enrolled",
  );
  check(
    /1 · Key/.test(locked) && /2 · Authenticator code/.test(locked),
    "the code is announced as step 2 before the PIN is typed",
  );
  check(
    (await page
      .getByRole("button", { name: "Skip to the guest vault" })
      .count()) === 1,
    "guest stays offered on the locked screen",
  );
  await page.getByLabel("PIN", { exact: true }).fill(PIN);
  await page.getByRole("button", { name: "Unlock", exact: true }).click();
  // Short PINs unwrap at up to 10M PBKDF2 iterations (PIN KDF cost scaling);
  // give the derivation plus the self-supplied second step room on slow CI.
  await page.waitForTimeout(8000);
  await finishUnlockSelfSupplied(page, "1-guest", { check, snap });
}

async function guestUnlockAfterReload(
  page,
  { check, snap, PIN, ORIGIN, BASE },
) {
  await page.goto(`${ORIGIN}${BASE}`, { waitUntil: "networkidle" });
  await page.waitForTimeout(1500);
  const reloaded = await snap(page, "1-guest-reloaded");
  check(/^Unlock$/m.test(reloaded), "a reload lands on Unlock");
  check(
    /2 · Authenticator code/.test(reloaded),
    "step 2 is announced after a reload",
  );
  await page.getByLabel("PIN", { exact: true }).fill(PIN);
  await page.getByRole("button", { name: "Unlock", exact: true }).click();
  // Short PINs unwrap at up to 10M PBKDF2 iterations (PIN KDF cost scaling);
  // give the derivation plus the self-supplied second step room on slow CI.
  await page.waitForTimeout(8000);
  await finishUnlockSelfSupplied(page, "1-guest-reload", { check, snap });
}
