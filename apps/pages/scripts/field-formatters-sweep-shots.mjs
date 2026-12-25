#!/usr/bin/env node
/**
 * WebKit sweep evidence for typed field formatters (not a merge gate).
 *
 *   cd apps/pages
 *   EVIDENCE_DIST=dist SWEEP_PHASE=after SWEEP_PROFILE=default \
 *     SWEEP_OUT=/cursor/stores/bot/sweep/field-formatters/screenshots/after/default \
 *     npm run sweep:field-formatters
 *
 * Serves the built pages on localhost, seals one vault per profile, and types
 * into a new card (`.card`), bank-account IBAN, driving licence, and contact
 * telephone. Two WebKit viewports share the run: iPhone 14 writes the base
 * PNG, iPad Mini writes the same name with an `-ipad` suffix.
 *
 *   typed-card-number.png
 *   typed-iban.png
 *   typed-licence.png
 *   typed-phone.png
 *
 * Screenshots land under
 * `/cursor/stores/bot/sweep/field-formatters/screenshots/{before,after}/<profile>/`.
 *
 * The vault is sealed with a passkey and the WebAuthn mock only. There is
 * no PIN or master-password fallback. A door that still offers those is a
 * product policy issue (#3121/#3120) and this run fails.
 *
 * WebKit's origin-private file system rejects a throwaway browser context, so
 * each device gets a persistent profile. Without one the shell stops on
 * "OpenSesame could not start." and the door never paints.
 */
import fs from "node:fs";
import path from "node:path";
import { devices, webkit } from "@playwright/test";
import { createPage, doorSetup } from "./lib/front-door.mjs";
import { openSettingsCategory } from "./lib/pages-journey.mjs";
import { serveLoopbackDist } from "./lib/static-origin-harness.mjs";
import {
  confirmMinimal,
  dismissGateOffers,
  finishCustom,
} from "./lib/verification-checklist-setup.mjs";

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

const DEVICES = [
  { name: "iPhone 14", suffix: "" },
  { name: "iPad Mini", suffix: "-ipad" },
];

const PACKS = [
  { title: "Card", extension: ".card", route: "vault/new/card" },
  {
    title: "Bank account",
    extension: ".bank",
    route: "vault/new/bank-account",
  },
  {
    title: "Driving licence",
    extension: ".dl",
    route: "vault/new/drivers-license",
  },
  { title: "Contact", extension: ".contact", route: "vault/new/contact" },
];

/** Chromium CDP authenticator. WebKit has no CDP session; see `installPasskey`. */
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
const CARD_NUMBER = "4111 1111 1111 1111";
const IBAN = "gb82west12345698765432";
const LICENCE = "d1234567";
const PHONE = "4155550100";

const emptyShot = async () => "";
const emptyRecord = { checks: [] };

if (
  !PHASE ||
  !["before", "after"].includes(PHASE) ||
  !PROFILE ||
  !outDir ||
  !SETUP[PROFILE]
) {
  console.error(
    "SWEEP_PHASE=before|after SWEEP_PROFILE=minimal|default|custom|full SWEEP_OUT=<dir> required",
  );
  process.exit(2);
}
if (!fs.existsSync(path.join(dist, "index.html"))) {
  console.error(`missing build at ${dist}`);
  process.exit(2);
}
if (!devices["iPhone 14"] || !devices["iPad Mini"]) {
  console.error("Playwright devices iPhone 14 and iPad Mini are required");
  process.exit(2);
}

fs.mkdirSync(outDir, { recursive: true });

function shot(page, name, suffix) {
  return page.screenshot({
    path: path.join(outDir, `${name}${suffix}.png`),
    fullPage: true,
    animations: "disabled",
  });
}

/**
 * True when any match is on screen.
 *
 * `locator.isVisible()` throws when the locator matches more than one node.
 * Catching that and treating it as hidden lets a PIN or password door, or a
 * field that is already in the editor, look absent.
 */
async function visible(locator) {
  const count = await locator.count();
  for (let index = 0; index < count; index += 1) {
    if (await locator.nth(index).isVisible()) return true;
  }
  return false;
}

async function clearOverlays(page) {
  await dismissGateOffers(page);
  for (const label of ["Exit tutorial", "Skip tutorial", "Not now"]) {
    const button = page.getByRole("button", { name: label, exact: true });
    if (await visible(button)) await button.click();
  }
  await page.keyboard.press("Escape").catch(() => undefined);
  const recovery = page.getByRole("dialog", { name: "Save your recovery key" });
  if (await visible(recovery)) {
    await recovery.getByRole("button", { name: "Remind me later" }).click();
    await recovery.waitFor({ state: "detached", timeout: 10_000 });
  }
}

/**
 * Answer `navigator.credentials` with a virtual authenticator and a PRF
 * result. Chromium's CDP authenticator speaks PRF itself. WebKit uses
 * Playwright's credential store, then this init script attaches the PRF
 * bytes the vault seal requires. The script is registered after
 * `credentials.install` so it wraps that store, not the browser's own.
 */
async function installPasskey(context, page) {
  try {
    const cdp = await context.newCDPSession(page);
    await cdp.send("WebAuthn.enable");
    await cdp.send("WebAuthn.addVirtualAuthenticator", {
      options: VAULT_AUTHENTICATOR,
    });
    return;
  } catch {
    // WebKit has no CDP WebAuthn domain.
  }
  if (context.credentials?.install) await context.credentials.install();
  await context.addInitScript(() => {
    const PublicKey = globalThis.PublicKeyCredential;
    if (PublicKey) {
      const readCaps = PublicKey.getClientCapabilities?.bind(PublicKey);
      PublicKey.getClientCapabilities = async () => {
        const caps = readCaps ? await readCaps() : {};
        return { ...caps, "extension:prf": true };
      };
      PublicKey.isUserVerifyingPlatformAuthenticatorAvailable = async () =>
        true;
    }
    const creds = navigator.credentials;
    if (!creds || globalThis.__sweepPrf) return;
    const attach = async (credential, options) => {
      if (!credential?.getClientExtensionResults) return credential;
      if (!options?.publicKey?.extensions?.prf) return credential;
      const salt = options.publicKey.extensions.prf.eval?.first;
      const first = await crypto.subtle.digest(
        "SHA-256",
        salt ?? new Uint8Array([1]),
      );
      credential.getClientExtensionResults = () => ({
        prf: { results: { first } },
      });
      return credential;
    };
    for (const verb of ["create", "get"]) {
      const call = creds[verb].bind(creds);
      creds[verb] = async (options) => attach(await call(options), options);
    }
    globalThis.__sweepPrf = true;
  });
}

async function dismissRecovery(page) {
  const sheet = page.getByRole("dialog", { name: "Save your recovery key" });
  if (!(await visible(sheet))) {
    const appeared = await sheet
      .waitFor({ timeout: 4_000 })
      .then(() => true)
      .catch(() => false);
    if (!appeared) return;
  }
  await sheet.getByRole("button", { name: "Remind me later" }).click();
  await sheet.waitFor({ state: "detached", timeout: 10_000 });
}

async function vaultOpen(page) {
  await page
    .getByRole("button", { name: "Lock vault" })
    .locator("visible=true")
    .first()
    .waitFor(PATIENCE);
}

const PASSKEY_POLICY =
  "PIN and master password are not a fallback. A door that still offers them is a product policy issue (#3121/#3120).";

/**
 * True when the create door still offers a PIN or a master password.
 * Scoped to `.unlock` so a password field in the open vault is not a door.
 */
async function pinOrPasswordDoor(page) {
  const door = page.locator(".unlock");
  const affordances = [
    door.getByRole("tab", { name: "PIN", exact: true }),
    door.getByRole("tab", { name: "Password", exact: true }),
    door.getByLabel("Device PIN", { exact: true }),
    door.getByLabel("Confirm PIN", { exact: true }),
    door.getByLabel("Password", { exact: true }),
    door.getByLabel("Type it again", { exact: true }),
    door.getByRole("button", {
      name: "Use a passkey or PIN instead",
      exact: true,
    }),
    door.getByRole("button", {
      name: "Use a password instead",
      exact: true,
    }),
    door.getByRole("button", {
      name: /^(Create vault|Seal) with PIN$/,
    }),
    door.getByRole("button", { name: "Create my vault", exact: true }),
    door.getByRole("button", {
      name: /^(Create vault|Seal) with password$/i,
    }),
  ];
  for (const affordance of affordances) {
    if (await visible(affordance)) return true;
  }
  return false;
}

/**
 * Passkey only, same ceremony as `sealWithPasskey` in `verify-first-vault.mjs`:
 * wait for "Create vault with passkey", click it, dismiss the recovery sheet,
 * then wait for Lock vault. A missing passkey fails the run. A door that still
 * shows a PIN or master password fails the run even when Lock vault appears.
 * Nothing here seals another way.
 */
async function sealVault(page) {
  const passkey = page.getByRole("button", {
    name: "Create vault with passkey",
    exact: true,
  });
  const appeared = await passkey
    .waitFor(PATIENCE)
    .then(() => true)
    .catch(() => false);
  if (!appeared) {
    const blocked = await pinOrPasswordDoor(page);
    throw new Error(
      blocked
        ? `Create vault with passkey was not offered. The door still shows a PIN or master password. ${PASSKEY_POLICY}`
        : `Create vault with passkey did not appear. ${PASSKEY_POLICY}`,
    );
  }
  await passkey.click();
  await dismissRecovery(page);
  const opened = await vaultOpen(page)
    .then(() => true)
    .catch(() => false);
  if (!opened) {
    const blocked = await pinOrPasswordDoor(page);
    throw new Error(
      blocked
        ? `Passkey seal did not open the vault. The door still shows a PIN or master password. ${PASSKEY_POLICY}`
        : `Passkey seal did not open the vault (Lock vault never appeared). ${PASSKEY_POLICY}`,
    );
  }
  // Lock vault can appear while the create door is still on screen. That is
  // still a PIN or master-password affordance, and it is not a fallback.
  if (await pinOrPasswordDoor(page)) {
    throw new Error(
      `Passkey seal opened the vault, but the door still shows a PIN or master password. ${PASSKEY_POLICY}`,
    );
  }
}

/**
 * Reach the create page (ADR 0232) or the setup picker, then the profile.
 * A build that still opens on "Set up your own" takes that road; the create
 * page takes "Choose features first".
 */
async function chooseProfile(page) {
  await dismissGateOffers(page);
  const choice = page.getByRole("button", {
    name: SETUP[PROFILE],
    exact: true,
  });
  const create = createPage(page);
  const setup = doorSetup(page);
  const legacy = page.getByRole("button", {
    name: "Set up your own",
    exact: true,
  });
  const passkey = page.getByRole("button", {
    name: "Create vault with passkey",
    exact: true,
  });
  const deviceLink = page.getByRole("button", {
    name: "Use a passkey or PIN instead",
    exact: true,
  });
  await choice
    .or(create)
    .or(setup)
    .or(legacy)
    .or(passkey)
    .or(deviceLink)
    .first()
    .waitFor(PATIENCE);
  if (!(await visible(choice))) {
    if (await visible(legacy)) {
      await legacy.click();
    } else if ((await visible(create)) || (await visible(setup))) {
      await setup.click();
    } else if (PROFILE === "default") {
      return;
    } else {
      throw new Error(`setup picker did not open for ${PROFILE}`);
    }
    await choice.waitFor(PATIENCE);
  }
  await dismissGateOffers(page);
  await choice.click();
  if (PROFILE === "minimal") await confirmMinimal(page, emptyShot, emptyRecord);
  if (PROFILE === "custom") await finishCustom(page, emptyShot, emptyRecord);
}

async function gotoVaultRoute(page, route) {
  const target = `${base}${route.replace(/^\//, "")}`;
  await page.evaluate((href) => {
    history.pushState(null, "", href);
    window.dispatchEvent(new PopStateEvent("popstate"));
  }, target);
}

async function enableCoreTypes(page) {
  const enable = page.getByRole("button", {
    name: "Turn on passwords, cards and notes",
    exact: true,
  });
  const offered = await enable
    .waitFor({ state: "visible", timeout: 4_000 })
    .then(() => true)
    .catch(() => false);
  if (offered) await enable.click();
}

/** Packs are not in the editor until their switch is on. */
async function enableFormatterPacks(page) {
  await openSettingsCategory(page, "Item types");
  const search = page.getByLabel("Search item types");
  await search.waitFor(PATIENCE);
  for (const pack of PACKS) {
    await search.fill(pack.title);
    const sw = page.getByRole("switch", { name: pack.title, exact: true });
    const seen = await sw
      .waitFor({ state: "visible", timeout: 8_000 })
      .then(() => true)
      .catch(() => false);
    if (!seen) continue;
    if ((await sw.getAttribute("aria-checked")) !== "true") await sw.click();
    await page.waitForFunction(
      (title) => {
        const node = [...document.querySelectorAll('[role="switch"]')].find(
          (el) => el.getAttribute("aria-label") === title,
        );
        return (
          node instanceof HTMLElement &&
          node.getAttribute("aria-checked") === "true" &&
          node.getAttribute("aria-busy") !== "true"
        );
      },
      pack.title,
      { timeout: 60_000 },
    );
  }
}

async function openTyped(page, pack) {
  await gotoVaultRoute(page, pack.route);
  const editor = page.locator(".editor");
  const unknown = page.getByRole("heading", { name: "Unknown item type" });
  await editor.or(unknown).first().waitFor(PATIENCE);
  if (await visible(unknown)) {
    throw new Error(`${pack.title} is not installed on this profile`);
  }
  await page
    .locator(".editor__ext")
    .filter({ hasText: pack.extension })
    .first()
    .waitFor(PATIENCE);
}

async function revealField(page, addName, label) {
  const labelled = page.getByLabel(label);
  // The editor already has this field when the label matches, including when
  // several nodes share it. Waiting on "Add …" then never returns.
  if ((await labelled.count()) === 0) {
    const add = page
      .getByRole("button", { name: addName, exact: true })
      .first();
    await add.waitFor(PATIENCE);
    await add.click();
  }
  const field = labelled.first();
  await field.waitFor(PATIENCE);
  return field;
}

async function typeInto(field, text) {
  await field.click();
  await field.fill("");
  await field.pressSequentially(text, { delay: 20 });
}

async function revealSecret(page, field, name) {
  const button = page.getByRole("button", {
    name: `Reveal ${name}`,
    exact: true,
  });
  if (!(await visible(button))) return;
  await button.click();
  const handle = await field.elementHandle();
  if (!handle) return;
  await page
    .waitForFunction(
      (node) => node instanceof HTMLInputElement && node.type !== "password",
      handle,
    )
    .catch(() => undefined);
}

async function captureFields(page, suffix) {
  await openTyped(page, PACKS[0]);
  const number = await revealField(page, "Add number", /^Number$/);
  await typeInto(number, CARD_NUMBER);
  await revealSecret(page, number, "number");
  await number.scrollIntoViewIfNeeded();
  await page.waitForTimeout(150);
  await shot(page, "typed-card-number", suffix);

  await openTyped(page, PACKS[1]);
  const iban = await revealField(page, "Add iban", /^IBAN$/);
  await typeInto(iban, IBAN);
  await revealSecret(page, iban, "iban");
  await iban.scrollIntoViewIfNeeded();
  await page.waitForTimeout(150);
  await shot(page, "typed-iban", suffix);

  await openTyped(page, PACKS[2]);
  const country = page.getByLabel(/Issuing country/);
  await country.waitFor(PATIENCE);
  await country.selectOption("US");
  const licence = await revealField(
    page,
    "Add licence number",
    /^Licence number$/,
  );
  await typeInto(licence, LICENCE);
  await revealSecret(page, licence, "licence number");
  await licence.scrollIntoViewIfNeeded();
  await page.waitForTimeout(150);
  await shot(page, "typed-licence", suffix);

  await openTyped(page, PACKS[3]);
  const phoneField = await revealField(page, "Add telephone", /^Telephone/);
  await typeInto(phoneField, PHONE);
  await phoneField.scrollIntoViewIfNeeded();
  await page.waitForTimeout(150);
  await shot(page, "typed-phone", suffix);
}

async function walkDevice(url, device) {
  const options = { ...devices[device.name] };
  delete options.defaultBrowserType;
  // A normal WebKit context fails `navigator.storage.getDirectory()` and the
  // shell never leaves the boot error. A profile lets OPFS open.
  const userDataDir = fs.mkdtempSync("/tmp/ff-sweep-");
  const context = await webkit.launchPersistentContext(userDataDir, options);
  await context.addInitScript(() => {
    Object.defineProperty(navigator, "webdriver", { get: () => false });
  });
  const page = await context.newPage();
  page.on("pageerror", (error) => {
    console.error(`pageerror: ${error.message}`);
  });
  try {
    await installPasskey(context, page);
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await clearOverlays(page);
    await chooseProfile(page);
    await sealVault(page);
    await page
      .waitForFunction(() => navigator.serviceWorker?.controller, null, {
        timeout: 30_000,
      })
      .catch(() => undefined);
    await clearOverlays(page);
    await enableCoreTypes(page);
    await clearOverlays(page);
    await enableFormatterPacks(page);
    await clearOverlays(page);
    await captureFields(page, device.suffix);
    console.log(`OK ${PHASE}/${PROFILE} ${device.name} → ${outDir}`);
  } finally {
    await context.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
}

const served = await serveLoopbackDist({ dist, base, host: "localhost" });
try {
  for (const device of DEVICES) {
    await walkDevice(served.href, device);
  }
  console.log(`OK ${PHASE}/${PROFILE} → ${outDir}`);
} catch (error) {
  console.error(`FAIL ${PHASE}/${PROFILE}: ${error.message}`);
  process.exitCode = 1;
} finally {
  await served.close();
}
