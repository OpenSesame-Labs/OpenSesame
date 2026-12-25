#!/usr/bin/env node
/**
 * Sweep evidence for onboarding restore PR #3120 (not a merge gate).
 *
 *   cd apps/pages
 *   EVIDENCE_DIST=dist SWEEP_PHASE=after SWEEP_PROFILE=default \
 *     SWEEP_OUT=/cursor/stores/bot/sweep/onboarding-restore/screenshots/after/default \
 *     PLAYWRIGHT_CHROMIUM=/usr/bin/google-chrome \
 *     node scripts/onboarding-restore-sweep-shots.mjs
 *
 * PNGs: front-door.png, setup-picker.png, vault-create.png, first-vault.png, add-password-item.png
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import {
  confirmMinimal,
  dismissGateOffers,
  finishCustom,
} from "./lib/verification-checklist-setup.mjs";
import { waitPastSetup } from "./lib/verification-checklist-shot.mjs";
import { serveLoopbackDist } from "./lib/static-origin-harness.mjs";

const PHASE = process.env.SWEEP_PHASE;
const PROFILE = process.env.SWEEP_PROFILE;
const outDir = process.env.SWEEP_OUT;
const dist =
  process.env.EVIDENCE_DIST ?? path.resolve(import.meta.dirname, "../dist");
const base = process.env.VITE_BASE ?? "/OpenSesame/";

const SETUP = {
  minimal: "Minimal",
  default: "Default",
  custom: "Custom",
  full: "Full",
};

if (!PHASE || !PROFILE || !outDir || !SETUP[PROFILE]) {
  console.error(
    "SWEEP_PHASE=before|after SWEEP_PROFILE=minimal|default|custom|full SWEEP_OUT=<dir> required",
  );
  process.exit(2);
}
if (!fs.existsSync(path.join(dist, "index.html"))) {
  console.error(`missing build at ${dist}`);
  process.exit(2);
}

fs.mkdirSync(outDir, { recursive: true });

const VAULT_AUTHENTICATOR = {
  protocol: "ctap2",
  ctap2Version: "ctap2_1",
  transport: "internal",
  hasResidentKey: true,
  hasUserVerification: true,
  isUserVerified: true,
  automaticPresenceSimulation: true,
  hasPrf: true,
};

const PATIENCE = { timeout: 90_000 };
const PASSWORD = "correct horse battery staple";
const SENTINEL = "sweep-login-credential-9";

async function shot(page, name) {
  await page.screenshot({
    path: path.join(outDir, `${name}.png`),
    fullPage: true,
    animations: "disabled",
  });
}

async function clearOverlays(page) {
  await dismissGateOffers(page);
  for (const label of ["Exit tutorial", "Skip tutorial", "Not now"]) {
    const button = page.getByRole("button", { name: label, exact: true });
    if (await button.isVisible().catch(() => false)) await button.click();
  }
  await page.keyboard.press("Escape");
  const recovery = page.getByRole("dialog", { name: "Save your recovery key" });
  if (await recovery.isVisible().catch(() => false)) {
    await recovery.getByRole("button", { name: "Remind me later" }).click();
    await recovery.waitFor({ state: "detached", timeout: 10_000 });
  }
}

async function addAuthenticator(context, page) {
  const cdp = await context.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: VAULT_AUTHENTICATOR,
  });
}

async function vaultOpen(page) {
  await page
    .getByRole("button", { name: "Lock vault" })
    .locator("visible=true")
    .first()
    .waitFor(PATIENCE);
}

const emptyShot = async () => "";
const emptyRecord = { checks: [] };

async function pickInstallProfile(page, choice) {
  await dismissGateOffers(page);
  const choiceButton = page.getByRole("button", { name: choice, exact: true });
  await choiceButton.waitFor({ state: "visible", timeout: 15_000 });
  await choiceButton.click();
  if (choice === "Minimal") await confirmMinimal(page, emptyShot, emptyRecord);
  if (choice === "Custom") await finishCustom(page, emptyShot, emptyRecord);
  if (PHASE === "after") {
    await page
      .getByRole("button", { name: "Create vault with passkey", exact: true })
      .waitFor(PATIENCE);
    return;
  }
  await waitPastSetup(page);
}

/** After branch: passkey seal from the unlock/create gate. */
async function sealPasskey(page) {
  const seal = page.getByRole("button", {
    name: "Create vault with passkey",
    exact: true,
  });
  await seal.waitFor(PATIENCE);
  await shot(page, "vault-create");
  await seal.click();
  const sheet = page.getByRole("dialog", { name: "Save your recovery key" });
  await sheet.waitFor(PATIENCE);
  await sheet.getByRole("button", { name: "Remind me later" }).click();
  await sheet.waitFor({ state: "detached", timeout: 10_000 });
}

/** Before main: master-password vault create on the door form. */
async function sealPasswordDoor(page) {
  const pass = page.getByLabel("Password", { exact: true });
  await pass.waitFor(PATIENCE);
  await pass.fill(PASSWORD);
  await page.getByLabel("Type it again", { exact: true }).fill(PASSWORD);
  await shot(page, "vault-create");
  await page.getByRole("button", { name: "Create my vault" }).click();
  const sheet = page.getByRole("dialog", { name: "Save your recovery key" });
  if (await sheet.isVisible().catch(() => false)) {
    await sheet.getByRole("button", { name: "Remind me later" }).click();
    await sheet.waitFor({ state: "detached", timeout: 10_000 });
  }
}

async function walkAfter(page) {
  await clearOverlays(page);
  await page
    .getByRole("button", { name: "Set up your own", exact: true })
    .waitFor(PATIENCE);
  await shot(page, "front-door");
  await page.getByRole("button", { name: "Set up your own", exact: true }).click();
  const choice = page.getByRole("button", { name: SETUP[PROFILE], exact: true });
  await choice.waitFor(PATIENCE);
  if (PROFILE === "default") await choice.focus();
  await shot(page, "setup-picker");
  await pickInstallProfile(page, SETUP[PROFILE]);
  await sealPasskey(page);
  await vaultOpen(page);
  await shot(page, "first-vault");
}

async function gotoVaultRoute(page, route) {
  const target = `${base}${route.replace(/^\//, "")}`;
  await page.evaluate((href) => {
    history.pushState(null, "", href);
    window.dispatchEvent(new PopStateEvent("popstate"));
  }, target);
}

async function ensurePasswordsCapability(page) {
  const passwordsRow = page
    .locator(".vtree__row", { hasText: /^passwords$/i })
    .first();
  if (await passwordsRow.isVisible().catch(() => false)) return;
  const enable = page.getByRole("button", {
    name: "Turn on passwords, cards and notes",
    exact: true,
  });
  if (await enable.isVisible().catch(() => false)) {
    await enable.click();
    await passwordsRow.waitFor(PATIENCE);
    return;
  }
  await gotoVaultRoute(page, "vault");
  await page
    .getByRole("link", { name: /^Passwords$/i })
    .first()
    .waitFor(PATIENCE)
    .catch(() => passwordsRow.waitFor(PATIENCE));
}

/** Password login item; minimal turns on core types first, then saves a login. */
async function captureAddPasswordItem(page) {
  await ensurePasswordsCapability(page);
  await gotoVaultRoute(page, "vault/new/login");
  const nameField = page.getByLabel("Name", { exact: true });
  await nameField.waitFor(PATIENCE);
  await nameField.fill("Sweep login");
  await page.getByLabel(/Username/).fill("sweep-user@example.com");
  const pass = page.getByLabel("Password", { exact: true });
  await pass.waitFor(PATIENCE);
  await pass.fill(SENTINEL);
  const save = page.getByRole("button", { name: "Save item" });
  await save.waitFor({ state: "visible", ...PATIENCE });
  await save.click();
  await page
    .getByRole("heading", { name: /Choose what to save/i })
    .waitFor({ state: "hidden", timeout: 15_000 })
    .catch(() => undefined);
  const passwordsRow = page
    .locator(".vtree__row", { hasText: /^passwords$/i })
    .first();
  await passwordsRow.waitFor(PATIENCE);
  await page
    .locator(".vtree__row", { hasText: "Sweep login" })
    .first()
    .waitFor(PATIENCE);
  const secretRow = page
    .locator(".vtree__row", { hasText: /secret/i })
    .filter({ hasText: "Sweep login" });
  if ((await secretRow.count()) > 0) {
    throw new Error(
      "Expected a Password login item under passwords, not a generic Secret",
    );
  }
}

async function walkBefore(page) {
  await clearOverlays(page);
  await shot(page, "front-door");
  await page.getByRole("button", { name: "Choose features first", exact: true }).click();
  await page
    .getByRole("button", { name: SETUP[PROFILE], exact: true })
    .waitFor(PATIENCE);
  await shot(page, "setup-picker");
  await pickInstallProfile(page, SETUP[PROFILE]);
  const passField = page.getByLabel("Password", { exact: true });
  if (await passField.isVisible().catch(() => false)) {
    await sealPasswordDoor(page);
  } else {
    await sealPasskey(page);
  }
  await vaultOpen(page);
  await shot(page, "first-vault");
}

const served = await serveLoopbackDist({ dist, base, host: "localhost" });
const url = served.href;
const closeServer = () => served.close();
const browser = await chromium.launch({
  executablePath: process.env.PLAYWRIGHT_CHROMIUM || undefined,
  args: ["--no-sandbox", "--disable-dev-shm-usage"],
});

try {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
  });
  await context.addInitScript(() => {
    Object.defineProperty(navigator, "webdriver", { get: () => false });
  });
  const page = await context.newPage();
  await addAuthenticator(context, page);
  page.on("pageerror", (error) => {
    console.error(`pageerror: ${error.message}`);
  });
  await page.goto(url, { waitUntil: "domcontentloaded" });
  if (PHASE === "after") await walkAfter(page);
  else await walkBefore(page);
  await clearOverlays(page);
  await page.waitForFunction(() => navigator.serviceWorker.controller, null, {
    timeout: 30_000,
  });
  await page.waitForTimeout(500);
  await clearOverlays(page);
  await captureAddPasswordItem(page);
  await shot(page, "add-password-item");
  console.log(`OK ${PHASE}/${PROFILE} → ${outDir}`);
} catch (error) {
  console.error(`FAIL ${PHASE}/${PROFILE}: ${error.message}`);
  process.exitCode = 1;
} finally {
  await browser.close();
  await closeServer();
}