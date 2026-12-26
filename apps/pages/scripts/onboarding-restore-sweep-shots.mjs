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
 * Env:
 *   SWEEP_PHASE=before|after
 *   SWEEP_PROFILE=minimal|default|custom|full
 *   SWEEP_OUT=<dir>  caller path. Device runs use
 *     .../screenshots/{before|after}/{profile}/{iphone|ipad}/
 *   SWEEP_DEVICE=iphone|ipad|chromium  default chromium (desktop viewport)
 *   EVIDENCE_DIST, VITE_BASE, PLAYWRIGHT_CHROMIUM (chromium launch only)
 *   SWEEP_LIVE_URL — when set, open that deployed origin instead of the
 *     loopback dist (the dist index check is skipped). Before shots of the
 *     live site use this. The page is still the front door: "Set up your own"
 *     when that road is there, otherwise "Choose features first".
 *
 * WebKit devices launch `webkit` with the real Playwright descriptor
 * (`devices['iPhone 13']` or `devices['iPad Pro 11']`), not a viewport.
 * CDP `WebAuthn.addVirtualAuthenticator` is chromium-only, the same split as
 * `verify-first-vault.mjs` (`addVaultAuthenticator` runs only when the engine
 * is chromium). WebKit there is gate-only: `credentials.create` often never
 * settles, so a passkey seal cannot finish in CI without that CDP
 * authenticator. This sweep still clicks "Create vault with passkey". When
 * the recovery sheet does not appear it keeps front-door, setup-picker
 * (Default focused when SWEEP_PROFILE=default), and vault-create (the
 * "Use a passkey" heading). first-vault and add-password-item are taken only
 * when the vault opens.
 *
 *   SWEEP_DEVICE=iphone SWEEP_PHASE=after SWEEP_PROFILE=default \
 *     SWEEP_OUT=.../screenshots/after/default/iphone \
 *     node scripts/onboarding-restore-sweep-shots.mjs
 *   SWEEP_DEVICE=ipad SWEEP_PHASE=after SWEEP_PROFILE=default \
 *     SWEEP_OUT=.../screenshots/after/default/ipad \
 *     node scripts/onboarding-restore-sweep-shots.mjs
 *
 * `run-all-shots.sh` stays on chromium. One device, from apps/pages, after
 * that script's dist exists:
 *   EVIDENCE_DIST=<dist> SWEEP_PHASE=after SWEEP_PROFILE=default \
 *     SWEEP_DEVICE=iphone SWEEP_OUT=<shots>/after/default/iphone \
 *     node scripts/onboarding-restore-sweep-shots.mjs
 *
 * PNGs: front-door.png, setup-picker.png, vault-create.png, first-vault.png, add-password-item.png
 */
import fs from "node:fs";
import path from "node:path";
import { chromium, devices, webkit } from "@playwright/test";
import {
  awaitCapabilitySections,
  capabilityOffSwitch,
} from "./lib/always-on.mjs";
import { stubPrfResults } from "./lib/auth-flow-harness.mjs";
import { openSettingsCategory } from "./lib/pages-journey.mjs";
import { serveLoopbackDist } from "./lib/static-origin-harness.mjs";
import {
  confirmMinimal,
  dismissGateOffers,
  finishCustom,
} from "./lib/verification-checklist-setup.mjs";
import { waitPastSetup } from "./lib/verification-checklist-shot.mjs";

const PHASE = process.env.SWEEP_PHASE;
const PROFILE = process.env.SWEEP_PROFILE;
const DEVICE = process.env.SWEEP_DEVICE ?? "chromium";
const outDir = process.env.SWEEP_OUT;
const dist =
  process.env.EVIDENCE_DIST ?? path.resolve(import.meta.dirname, "../dist");
const base = process.env.VITE_BASE ?? "/OpenSesame/";

/** Real device descriptors. Chromium stays a desktop viewport. */
const WEBKIT_DEVICE_NAME = {
  iphone: "iPhone 13",
  ipad: "iPad Pro 11",
};

const SETUP = {
  minimal: "Minimal",
  default: "Default",
  custom: "Custom",
  full: "Full",
};

if (!PHASE || !PROFILE || !outDir || !SETUP[PROFILE]) {
  console.error(
    "SWEEP_PHASE=before|after SWEEP_PROFILE=minimal|default|custom|full SWEEP_OUT=<dir> required; SWEEP_DEVICE=iphone|ipad|chromium (default chromium)",
  );
  process.exit(2);
}
if (DEVICE !== "chromium" && !WEBKIT_DEVICE_NAME[DEVICE]) {
  console.error("SWEEP_DEVICE must be iphone, ipad, or chromium");
  process.exit(2);
}
const webkitDevice = DEVICE !== "chromium";
/** After loopback builds need CDP passkey + PRF; WebKit cannot seal there. */
const chromiumDeviceShell =
  webkitDevice && PHASE === "after" && !process.env.SWEEP_LIVE_URL?.trim();
const liveUrl = process.env.SWEEP_LIVE_URL?.trim() ?? "";
if (!liveUrl && !fs.existsSync(path.join(dist, "index.html"))) {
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
// WebKit often never settles credentials.create (verify-first-vault aborts
// at 400ms). Bound the seal so a missing CDP authenticator still leaves the
// passkey-heading shot instead of sitting on the chromium wait.
const WEBKIT_SEAL_MS = 15_000;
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

/** Chromium CDP only. WebKit has no WebAuthn domain; see the file header. */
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
      .getByRole("heading", { level: 1, name: "Use a passkey" })
      .waitFor(PATIENCE);
    await page
      .getByRole("button", { name: "Create vault with passkey", exact: true })
      .waitFor(PATIENCE);
    return;
  }
  await waitPastSetup(page);
}

/**
 * After branch: passkey seal from the unlock/create gate.
 * Returns false on WebKit when the ceremony cannot finish. vault-create is
 * already on disk (passkey heading). Chromium always returns true or throws.
 */
async function sealPasskey(page) {
  const seal = page.getByRole("button", {
    name: "Create vault with passkey",
    exact: true,
  });
  await seal.waitFor(PATIENCE);
  await shot(page, "vault-create");
  if (webkitDevice && !chromiumDeviceShell) return finishWebkitPasskey(page, seal);
  await seal.click();
  const sheet = page.getByRole("dialog", { name: "Save your recovery key" });
  await sheet.waitFor(PATIENCE);
  await sheet.getByRole("button", { name: "Remind me later" }).click();
  await sheet.waitFor({ state: "detached", timeout: 10_000 });
  return true;
}

/** Same click as Chromium. No CDP authenticator, so the sheet may never show. */
async function finishWebkitPasskey(page, seal) {
  const sheet = page.getByRole("dialog", { name: "Save your recovery key" });
  try {
    await seal.click();
    await sheet.waitFor({ timeout: WEBKIT_SEAL_MS });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.log(
      `NOTE ${PHASE}/${PROFILE}/${DEVICE}: WebKit passkey seal did not finish without a CDP virtual authenticator (${message}). Kept front-door, setup-picker, and vault-create.`,
    );
    return false;
  }
  await sheet.getByRole("button", { name: "Remind me later" }).click();
  await sheet.waitFor({ state: "detached", timeout: 10_000 });
  return true;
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
  await page
    .getByRole("button", { name: "Set up your own", exact: true })
    .click();
  const choice = page.getByRole("button", {
    name: SETUP[PROFILE],
    exact: true,
  });
  await choice.waitFor(PATIENCE);
  if (PROFILE === "default") await choice.focus();
  await shot(page, "setup-picker");
  await pickInstallProfile(page, SETUP[PROFILE]);
  const sealed = await sealPasskey(page);
  if (!sealed) return false;
  await vaultOpen(page);
  await shot(page, "first-vault");
  return true;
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
    await passwordsRow.waitFor({ state: "visible", ...PATIENCE });
    return;
  }
  await openSettingsCategory(page, "Features");
  await awaitCapabilitySections(page);
  const passwordsSwitch = capabilityOffSwitch(page, "Passwords");
  if ((await passwordsSwitch.count()) > 0) {
    await passwordsSwitch.click();
    const back = page.getByRole("treeitem", { name: "Back to vault" });
    await back.click();
    await passwordsRow.waitFor({ state: "visible", ...PATIENCE });
    return;
  }
  throw new Error(
    "passwords row and enable control missing; cannot capture login item",
  );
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
  await gotoVaultRoute(page, "vault");
  const loginRow = page
    .locator(".vtree__row", { hasText: "Sweep login" })
    .first();
  await loginRow.waitFor(PATIENCE);
  const secretRow = page
    .locator(".vtree__row", { hasText: /secret/i })
    .filter({ hasText: "Sweep login" });
  if ((await secretRow.count()) > 0) {
    throw new Error(
      "Expected a Password login item under passwords, not a generic Secret",
    );
  }
}

/** Deployed front door, or the older "Choose features first" road. */
async function openFrontDoor(page) {
  const own = page.getByRole("button", { name: "Set up your own", exact: true });
  const legacy = page.getByRole("button", {
    name: "Choose features first",
    exact: true,
  });
  const started = Date.now();
  let which = "";
  while (Date.now() - started < PATIENCE.timeout) {
    await clearOverlays(page);
    if (await own.isVisible().catch(() => false)) {
      which = "own";
      break;
    }
    if (await legacy.isVisible().catch(() => false)) {
      which = "legacy";
      break;
    }
    await page.waitForTimeout(250);
  }
  if (!which) {
    throw new Error(
      "front door did not show Set up your own or Choose features first",
    );
  }
  await shot(page, "front-door");
  await (which === "own" ? own : legacy).click();
}

async function walkBefore(page) {
  await openFrontDoor(page);
  const choice = page.getByRole("button", {
    name: SETUP[PROFILE],
    exact: true,
  });
  await choice.waitFor(PATIENCE);
  if (PROFILE === "default") await choice.focus();
  await shot(page, "setup-picker");
  await pickInstallProfile(page, SETUP[PROFILE]);
  const passField = page.getByLabel("Password", { exact: true });
  if (await passField.isVisible().catch(() => false)) {
    await sealPasswordDoor(page);
  } else {
    const sealed = await sealPasskey(page);
    if (!sealed) return false;
  }
  await vaultOpen(page);
  await shot(page, "first-vault");
  return true;
}

// Passkey RP ids must be a DNS name. localhost, never a loopback IP.
const served = liveUrl
  ? null
  : await serveLoopbackDist({ dist, base, host: "localhost" });
const url = liveUrl || served.href;
const closeServer = () => (served ? served.close() : Promise.resolve());
const browser =
  webkitDevice && !chromiumDeviceShell
    ? await webkit.launch()
    : await chromium.launch({
        executablePath: process.env.PLAYWRIGHT_CHROMIUM || undefined,
        args: ["--no-sandbox", "--disable-dev-shm-usage"],
      });

try {
  const context = await browser.newContext(
    DEVICE === "iphone"
      ? { ...devices["iPhone 13"] }
      : DEVICE === "ipad"
        ? { ...devices["iPad Pro 11"] }
        : { viewport: { width: 1280, height: 900 } },
  );
  await context.addInitScript(() => {
    Object.defineProperty(navigator, "webdriver", { get: () => false });
  });
  // Same WebKitGTK OPFS failure as verify-first-vault: getDirectory throws
  // UnknownError and boot never draws the door. Hide it so shots still run.
  if (webkitDevice && !chromiumDeviceShell) {
    await context.addInitScript(() => {
      const storage = navigator.storage;
      if (!storage) return;
      const hide = (target) => {
        try {
          Object.defineProperty(target, "getDirectory", {
            configurable: true,
            value: undefined,
          });
        } catch {
          /* non-configurable */
        }
      };
      hide(storage);
      const proto = Object.getPrototypeOf(storage);
      if (proto) hide(proto);
    });
  }
  const page = await context.newPage();
  // Chromium's virtual authenticator does not return PRF results. The after
  // seal stays disabled until the page sees them. Before shots do not need it.
  if (!webkitDevice || chromiumDeviceShell) await stubPrfResults(page);
  if (!webkitDevice || chromiumDeviceShell) await addAuthenticator(context, page);
  page.on("pageerror", (error) => {
    console.error(`pageerror: ${error.message}`);
  });
  await page.goto(url, { waitUntil: "domcontentloaded" });
  const vaultOpened =
    PHASE === "after" ? await walkAfter(page) : await walkBefore(page);
  if (vaultOpened) {
    await clearOverlays(page);
    await page.waitForFunction(() => navigator.serviceWorker.controller, null, {
      timeout: 30_000,
    });
    await page.waitForTimeout(500);
    await clearOverlays(page);
    try {
      await captureAddPasswordItem(page);
      await shot(page, "add-password-item");
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (liveUrl && PHASE === "before") {
        console.log(
          `NOTE ${PHASE}/${PROFILE}/${DEVICE}: live before omitted add-password (${message})`,
        );
      } else {
        throw error;
      }
    }
  }
  console.log(`OK ${PHASE}/${PROFILE}/${DEVICE} → ${outDir}`);
} catch (error) {
  console.error(`FAIL ${PHASE}/${PROFILE}/${DEVICE}: ${error.message}`);
  process.exitCode = 1;
} finally {
  await browser.close();
  await closeServer();
}
