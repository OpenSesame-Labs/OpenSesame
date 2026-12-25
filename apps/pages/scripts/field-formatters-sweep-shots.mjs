#!/usr/bin/env node
/**
 * WebKit sweep evidence for typed field formatters (not a merge gate).
 *
 * package.json script `sweep:field-formatters`:
 *
 *   cd apps/pages
 *   # Published app, unformatted fields. No passkey mock and no PIN seal.
 *   SWEEP_PHASE=before SWEEP_PROFILE=minimal npm run sweep:field-formatters
 *
 *   # Local build. EVIDENCE_DIST defaults to apps/pages/dist.
 *   EVIDENCE_DIST=dist SWEEP_PHASE=after SWEEP_PROFILE=default \
 *     npm run sweep:field-formatters
 *
 *   # Every profile (minimal, default, custom, full) when SWEEP_PROFILE is
 *   # omitted or `all`.
 *   SWEEP_PHASE=after npm run sweep:field-formatters
 *
 * `SWEEP_OUT` is the screenshot root. It defaults to
 * `/cursor/stores/bot/sweep/field-formatters/screenshots`.
 * Files land at `{before,after}/<profile>/{iphone,ipad}/` only (no loose
 * `typed-*.png` beside those folders). Per field (`card`, `iban`, `licence`,
 * `phone`):
 *
 *   typed-<field>-empty.png
 *   typed-<field>-mid-type.png
 *   typed-<field>-formatted.png
 *   typed-<field>-reject.png (after only)
 *   typed-<field>-keyboard.png (after, when a formatter sets inputmode)
 *
 * `before` opens https://opensesame-labs.github.io/OpenSesame/ (base path
 * `/OpenSesame/`). The published door can take several seconds to paint, and
 * it may still be the password create page. After gate offers are dismissed
 * it takes the guest road (`tapIntoGuestVault`). If that road is not up it
 * tries setup's skip paths, then reloads the production URL once. Those paths
 * are "Skip this step" and "Close". "Skip all" on the choice screen commits
 * Default and opens the passkey seal (`walkSetupCeremony`), so the before
 * walk never presses it. It never seals with a passkey, a PIN, or a password.
 * The shots show licence, phone, and card-style fields with no formatter
 * separators.
 *
 * `after` serves the local dist on loopback, installs the passkey mock, and
 * seals with "Create vault with passkey" only. It types grouped card and
 * IBAN values, a licence number, and a telephone, rejects a character the
 * formatter cannot keep, and checks `autoComplete="off"` plus a numeric or
 * tel keyboard where the formatter asks for one.
 *
 * `installGuideHooks` keeps the idle coach from firing during the walk, and
 * tutorial dismissals run before each seal so a missing support provider
 * does not sit on the door (`support_provider_missing`).
 *
 * WebKit's origin-private file system rejects a throwaway browser context, so
 * each device gets a persistent profile. Without one the shell stops on
 * "OpenSesame could not start." and the door never paints.
 */
import fs from "node:fs";
import path from "node:path";
import { devices, webkit } from "@playwright/test";
import {
  acceptLoopbackPasskeyHost,
  createPage,
  doorGuest,
  doorSetup,
  tapIntoGuestVault,
} from "./lib/front-door.mjs";
import { openSettingsCategory } from "./lib/pages-journey.mjs";
import { serveLoopbackDist } from "./lib/static-origin-harness.mjs";
import { installGuideHooks } from "./lib/unlock-idle-guide-browser.mjs";
import { webkitPasskeyMocks } from "./lib/webkit-passkey-mocks.mjs";
import {
  confirmMinimal,
  dismissGateOffers,
  finishCustom,
} from "./lib/verification-checklist-setup.mjs";

const PHASE = process.env.SWEEP_PHASE;
const PROFILE = process.env.SWEEP_PROFILE ?? "all";
const SCREENSHOT_ROOT =
  process.env.SWEEP_OUT ??
  "/cursor/stores/bot/sweep/field-formatters/screenshots";
const PRODUCTION_URL = "https://opensesame-labs.github.io/OpenSesame/";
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
  { name: "iPhone 14", folder: "iphone" },
  { name: "iPad Mini", folder: "ipad" },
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
// Patience (90s) and pack enable (60s) can run with no typing; keep idle above both.
const IDLE_GUIDE_MS = PATIENCE.timeout + 60_000;
/** A cold production boot paints the door well after DOMContentLoaded. */
const GUEST_PATIENCE = { timeout: 60_000 };
const CARD_DIGITS = "4111111111111111";
const CARD_GROUPS = "4111 1111 1111 1111";
const IBAN_RAW = "gb82west12345698765432";
const IBAN_GROUPS = "GB82 WEST 1234 5698 7654 32";
const LICENCE_RAW = "d1234567";
const LICENCE_SHOWN = "D1234567";
const PHONE_RAW = "4155550100";
const PHONE_GROUPS = "(415) 555-0100";

const emptyShot = async () => "";
const emptyRecord = { checks: [] };

function selectedProfiles() {
  if (PROFILE === "all") return Object.keys(SETUP);
  if (SETUP[PROFILE]) return [PROFILE];
  return null;
}

const profiles = selectedProfiles();
if (!PHASE || !["before", "after"].includes(PHASE) || !profiles) {
  console.error(
    "SWEEP_PHASE=before|after and SWEEP_PROFILE=minimal|default|custom|full|all are required",
  );
  process.exit(2);
}
if (PHASE === "after" && !fs.existsSync(path.join(dist, "index.html"))) {
  console.error(`missing build at ${dist}`);
  process.exit(2);
}
if (!devices["iPhone 14"] || !devices["iPad Mini"]) {
  console.error("Playwright devices iPhone 14 and iPad Mini are required");
  process.exit(2);
}

function shotDir(profile, folder) {
  return path.join(SCREENSHOT_ROOT, PHASE, profile, folder);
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

async function clickFirstVisible(locator) {
  const target = await firstVisible(locator);
  await target.click();
}

async function waitForAnyVisible(locator, { timeout } = PATIENCE) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await visible(locator)) return;
    await locator.page().waitForTimeout(150);
  }
  throw new Error(`timeout (${timeout}ms) waiting for a visible match`);
}

async function clearOverlays(page, { escape = true } = {}) {
  await dismissGateOffers(page);
  for (const label of ["Exit tutorial", "Skip tutorial", "Not now"]) {
    const button = page.getByRole("button", { name: label, exact: true });
    if (await visible(button)) await clickFirstVisible(button);
  }
  if (escape) {
    await page.keyboard.press("Escape").catch(() => undefined);
  }
  const recovery = page.getByRole("dialog", { name: "Save your recovery key" });
  if (await visible(recovery)) {
    await clickFirstVisible(
      recovery.getByRole("button", { name: "Remind me later" }),
    );
    await recovery.waitFor({ state: "detached", timeout: 10_000 });
  }
  await dismissKeptDraftToasts(page);
}

async function dismissKeptDraftToasts(page) {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const dismiss = page.getByRole("button", {
      name: /Dismiss notification: Unsaved item kept/,
    });
    if (!(await visible(dismiss))) return;
    await dismiss.first().click();
    await page.waitForTimeout(200);
  }
}

/** Leave the editor without seeding a kept-draft notice (Cancel settles first). */
async function leaveEditorWithoutKeep(page) {
  const cancel = page.getByRole("link", { name: "Cancel", exact: true });
  if (await visible(cancel)) {
    await clickFirstVisible(cancel);
    await page
      .locator(".editor")
      .first()
      .waitFor({ state: "hidden", timeout: 30_000 })
      .catch(() => undefined);
  }
  await dismissKeptDraftToasts(page);
  await clearOverlays(page);
}

/**
 * Virtual passkey for the after-phase seal. Chromium can use CDP WebAuthn;
 * WebKit has none, so install the same init-script mock as
 * `webkit-passkey-mocks.mjs` (PR #3121 install-profile sweeps).
 * Installed for `after` only. The published `before` walk does not seal.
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
    await context.addInitScript(webkitPasskeyMocks);
  }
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

async function vaultIsOpen(page) {
  return visible(
    page.getByRole("button", { name: "Lock vault" }).locator("visible=true"),
  );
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
 * wait for "Create vault with passkey", accept the localhost host heal, wait
 * until that button is enabled, click it, dismiss the recovery sheet, then
 * wait for Lock vault. A missing or still-disabled passkey fails the run. A
 * door that still shows a PIN or master password fails the run even when Lock
 * vault appears. Nothing here seals another way.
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
  // Loopback dist leaves the seal disabled until "Continue on localhost".
  const enabledBy = Date.now() + PATIENCE.timeout;
  while (Date.now() < enabledBy) {
    await acceptLoopbackPasskeyHost(page);
    if (await passkey.isEnabled().catch(() => false)) break;
    await page.waitForTimeout(250);
  }
  if (!(await passkey.isEnabled().catch(() => false))) {
    throw new Error(
      `Create vault with passkey stayed disabled. ${PASSKEY_POLICY}`,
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
async function chooseProfile(page, profile) {
  await dismissGateOffers(page);
  const choice = page.getByRole("button", {
    name: SETUP[profile],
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
  const featuresFirst = page.getByRole("button", {
    name: "Choose features first",
    exact: true,
  });
  await waitForAnyVisible(
    choice
      .or(create)
      .or(setup)
      .or(legacy)
      .or(passkey)
      .or(deviceLink)
      .or(featuresFirst),
    PATIENCE,
  );
  if (!(await visible(choice))) {
    if (await visible(legacy)) {
      await legacy.click();
    } else if (await visible(setup)) {
      await setup.click();
    } else if (await visible(featuresFirst)) {
      await featuresFirst.click();
    } else if (await visible(deviceLink)) {
      await clickFirstVisible(deviceLink);
      await waitForAnyVisible(passkey.or(create), PATIENCE);
      if (await visible(passkey)) {
        if (profile === "default") return;
        if (await visible(featuresFirst)) {
          await clickFirstVisible(featuresFirst);
        } else if (await visible(setup)) {
          await clickFirstVisible(setup);
        } else {
          throw new Error(`setup picker did not open for ${profile} at passkey door`);
        }
      }
    } else if ((await visible(create)) || (await visible(passkey))) {
      if (profile === "default") return;
      throw new Error(`setup picker did not open for ${profile}`);
    } else {
      throw new Error(`setup picker did not open for ${profile}`);
    }
    if (!(await visible(choice))) await waitForAnyVisible(choice, PATIENCE);
  }
  await dismissGateOffers(page);
  await clickFirstVisible(choice);
  if (profile === "minimal") await confirmMinimal(page, emptyShot, emptyRecord);
  if (profile === "custom") await finishCustom(page, emptyShot, emptyRecord);
}

function skipGuestButton(page) {
  return page.getByRole("button", {
    name: "Skip to the guest vault",
    exact: true,
  });
}

/** Guest door, guest skip, or an open vault: the before walk can leave setup. */
async function guestRoadReady(page) {
  return (
    (await visible(doorGuest(page))) ||
    (await visible(skipGuestButton(page))) ||
    (await vaultIsOpen(page))
  );
}

/**
 * The published door and the current one do not share a setup label.
 * "Choose features first" is the password page's setup road; "Set up your
 * own" is the later door. Either can hide the guest button until setup is
 * left. Skip all on the choice screen commits Default and opens the passkey
 * seal (`walkSetupCeremony`). After a setup road is open, press only
 * "Skip this step" or "Close", or return when the guest door, "Skip to the
 * guest vault", or an open vault is already on screen.
 */
async function trySetupSkipPaths(page) {
  if (await guestRoadReady(page)) return;
  for (const name of ["Choose features first", "Set up your own"]) {
    const opener = page.getByRole("button", { name, exact: true });
    if (!(await visible(opener))) continue;
    await dismissGateOffers(page);
    if (await guestRoadReady(page)) return;
    await clickFirstVisible(opener);
    break;
  }
  // Never "Skip all": on the published choice screen it commits Default.
  for (let step = 0; step < 6; step += 1) {
    if (await guestRoadReady(page)) return;
    let moved = false;
    for (const name of ["Skip this step", "Close"]) {
      const button = page.getByRole("button", { name, exact: true });
      if (!(await visible(button))) continue;
      await dismissGateOffers(page);
      if (await guestRoadReady(page)) return;
      await clickFirstVisible(button);
      moved = true;
      await page.waitForTimeout(400);
      break;
    }
    if (!moved) return;
  }
}

/** Guest road only. Offers are dismissed, then the shared tap. No seal. */
async function openGuest(page) {
  await dismissGateOffers(page);
  if (await vaultIsOpen(page)) return true;
  const guest = doorGuest(page);
  const skip = skipGuestButton(page);
  if (!(await visible(guest)) && !(await visible(skip))) {
    const ready = await waitForAnyVisible(guest.or(skip), GUEST_PATIENCE)
      .then(() => true)
      .catch(() => false);
    if (!ready) return false;
  }
  await dismissGateOffers(page);
  if (await visible(guest)) {
    const opened = await tapIntoGuestVault(page)
      .then(() => true)
      .catch(() => false);
    if (opened || (await vaultIsOpen(page))) return true;
  }
  if (!(await visible(skip))) return vaultIsOpen(page);
  await dismissGateOffers(page);
  await skip.click();
  return waitForAnyVisible(page.locator(".vault"), GUEST_PATIENCE)
    .then(() => true)
    .catch(() => vaultIsOpen(page));
}

/** The published page is a shell until the create door or setup paints. */
async function waitForPublishedDoor(page) {
  await waitForAnyVisible(
    doorGuest(page)
      .or(skipGuestButton(page))
      .or(
        page.getByRole("button", { name: "Choose features first", exact: true }),
      )
      .or(doorSetup(page))
      .or(page.getByRole("button", { name: "Skip all", exact: true }))
      .or(page.locator(".vault")),
    GUEST_PATIENCE,
  ).catch(() => undefined);
}

/**
 * Published app: open the guest vault. Setup is skipped, never sealed.
 * Formatter separators are a failure here.
 */
async function enterBefore(page, profile) {
  for (let pass = 0; pass < 2; pass += 1) {
    await dismissGateOffers(page);
    await clearOverlays(page);
    await waitForPublishedDoor(page);
    await trySetupSkipPaths(page);
    if (await openGuest(page)) return;
    if (await vaultIsOpen(page)) return;
    if (pass > 0) break;
    console.log(`before ${profile}: reloading production once`);
    await page.goto(PRODUCTION_URL, { waitUntil: "domcontentloaded" });
  }
  throw new Error(
    `before ${profile}: guest vault did not open; passkey seal was not used`,
  );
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

async function waitForVaultShell(page) {
  await waitForAnyVisible(page.locator(".vault"), PATIENCE);
  await vaultOpen(page);
}

/**
 * Settings → Item types, then the pack search. The first menu click can land
 * before the shell is ready; one retry opens the category again.
 */
async function itemTypeSearchReady(page, timeout) {
  await page
    .getByRole("heading", { name: "Item types", exact: true })
    .waitFor({ timeout });
  const search = page.getByLabel("Search item types");
  await search.waitFor({ state: "visible", timeout });
  // A first-visit offer arrives after the panel and covers the field.
  await page.waitForTimeout(1000);
  await clearOverlays(page);
  await search.scrollIntoViewIfNeeded();
  return search;
}

async function openItemTypeSearch(page) {
  await waitForVaultShell(page);
  let lastError = new Error("Item types search did not appear");
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const timeout = attempt === 0 ? 20_000 : PATIENCE.timeout;
    try {
      await clearOverlays(page);
      if (attempt === 1) {
        await page.keyboard.press("Escape").catch(() => undefined);
        await clearOverlays(page);
        await gotoVaultRoute(page, "settings/item-types");
      }
      const routed =
        attempt === 1
          ? await page
              .getByLabel("Search item types")
              .waitFor({ state: "visible", timeout: 8_000 })
              .then(() => true)
              .catch(() => false)
          : false;
      if (!routed) await openSettingsCategory(page, "Item types");
      await clearOverlays(page);
      return await itemTypeSearchReady(page, timeout);
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}

/** Packs are not in the editor until their switch is on. */
async function enableFormatterPacks(page) {
  const search = await openItemTypeSearch(page);
  for (const pack of PACKS) {
    await search.fill(pack.title, PATIENCE);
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
  await waitForAnyVisible(editor.or(unknown), PATIENCE);
  if (await visible(unknown)) {
    throw new Error(`${pack.title} is not installed on this profile`);
  }
  await page
    .locator(".editor__ext")
    .filter({ hasText: pack.extension })
    .first()
    .waitFor(PATIENCE);
}

async function firstVisible(locator) {
  const count = await locator.count();
  for (let index = 0; index < count; index += 1) {
    const candidate = locator.nth(index);
    if (await candidate.isVisible()) return candidate;
  }
  return locator.first();
}

async function revealField(page, addName, label) {
  const labelled = page.getByLabel(label);
  // Hidden duplicates share the label; count() alone can skip "Add …" wrongly.
  if (!(await visible(labelled))) {
    const add = page.getByRole("button", { name: addName, exact: true });
    const addVisible = await firstVisible(add);
    await addVisible.waitFor(PATIENCE);
    await addVisible.click();
  }
  const field = await firstVisible(labelled);
  await field.waitFor(PATIENCE);
  return field;
}

async function typeInto(field, text, { plain = false } = {}) {
  await field.click();
  await field.fill("");
  if (plain) {
    await field.fill(text);
    return;
  }
  await field.pressSequentially(text, { delay: 20 });
}

async function readSettled(field, ready) {
  let value = "";
  const deadline = Date.now() + 2_000;
  while (Date.now() < deadline) {
    value = await field.inputValue();
    if (ready(value)) return value;
    await field.page().waitForTimeout(40);
  }
  return value;
}

async function readStable(field, stableMs = 160) {
  // The first sample can still be the pre-keystroke value. A predicate of
  // `current === before` on that poll is a false pass, so it never returns.
  let value = await field.inputValue();
  const deadline = Date.now() + 2_000;
  while (Date.now() < deadline) {
    await field.page().waitForTimeout(40);
    const next = await field.inputValue();
    if (next !== value) {
      value = next;
      continue;
    }
    await field.page().waitForTimeout(stableMs);
    const settled = await field.inputValue();
    if (settled === value) return settled;
    value = settled;
  }
  return field.inputValue();
}

function plainField(value) {
  return value.length > 0 && !/[ ()\-./]/.test(value);
}

/** Letters and digits only. Separator characters stay `plainField`'s job. */
function fieldBody(value) {
  return value.replace(/[ ()\-./]/g, "");
}

/**
 * After-phase formatter output, not only a string that contains separators.
 * Exact `spec.shown` covers grouped card, IBAN, and phone text and the
 * case-only licence `D1234567`. The same body as `spec.shown` with separators
 * removed covers an uppercase IBAN that never grew spaces. The raw keystrokes
 * (`d1234567`, ungrouped card digits) are not formatter output.
 */
function matchesFormatterOutput(value, spec) {
  if (value === spec.shown) return true;
  const body = fieldBody(value);
  if (body === fieldBody(spec.raw)) return false;
  return body === fieldBody(spec.shown);
}

async function expectAutocompleteOff(field, name) {
  const auto = await field.getAttribute("autocomplete");
  if (auto !== "off") {
    throw new Error(`${name} autocomplete=${auto ?? "unset"}, expected off`);
  }
}

async function expectInputMode(field, name, mode) {
  const actual = await field.getAttribute("inputmode");
  if (actual !== mode) {
    throw new Error(`${name} inputmode=${actual ?? "unset"}, expected ${mode}`);
  }
}

async function expectRejects(field, name, char) {
  const before = await field.inputValue();
  await field.pressSequentially(char, { delay: 20 });
  const value = await readStable(field);
  if (value.includes(char) || value !== before) {
    throw new Error(`${name} accepted ${JSON.stringify(char)}: ${value}`);
  }
}

async function revealSecret(page, field, name) {
  const button = page.getByRole("button", {
    name: `Reveal ${name}`,
    exact: true,
  });
  // Hidden duplicates share the name. A bare click() is a strict-mode throw.
  if (!(await visible(button))) return;
  await clickFirstVisible(button);
  const handle = await field.elementHandle();
  if (!handle) return;
  await page
    .waitForFunction(
      (node) => node instanceof HTMLInputElement && node.type !== "password",
      handle,
    )
    .catch(() => undefined);
}

async function shootFocusedField(
  page,
  field,
  dir,
  basename,
  phase,
  { keepKeyboard = false, frame = "field" } = {},
) {
  await field.click();
  if (frame === "licence") {
    const countries = page.getByLabel(/Issuing country/);
    await waitForAnyVisible(countries, PATIENCE);
    const country = await firstVisible(countries);
    await country.scrollIntoViewIfNeeded();
  } else {
    await field.scrollIntoViewIfNeeded();
  }
  await page.waitForTimeout(phase === "after" ? 120 : 60);
  await clearOverlays(page, { escape: !keepKeyboard });
  await shoot(page, dir, basename);
}

async function shoot(page, dir, name) {
  await page.screenshot({
    path: path.join(dir, `${name}.png`),
    fullPage: false,
    animations: "disabled",
  });
}

async function captureFieldEvidence(page, dir, phase, slug, field, spec) {
  const plain = phase === "before";
  const prefix = `typed-${slug}`;
  const frame = slug === "licence" ? "licence" : "field";
  const shoot = (basename, opts) =>
    shootFocusedField(page, field, dir, basename, phase, {
      ...opts,
      frame,
    });

  await field.click();
  await field.fill("");
  await shoot(`${prefix}-empty`);

  await field.click();
  await field.fill("");
  await typeInto(field, spec.partial, { plain: false });
  await shoot(`${prefix}-mid-type`);

  await field.click();
  await field.fill("");
  await typeInto(field, spec.raw, { plain: false });
  if (plain) {
    // First non-empty sample is still the raw keystrokes while a formatter
    // catches up. Wait until the value stops changing, then reject the
    // after-phase display (`spec.shown`) as well as separator characters.
    const value = await readStable(field);
    if (!value) throw new Error(`before ${spec.name} stayed empty after typing`);
    if (
      value === spec.shown ||
      matchesFormatterOutput(value, spec) ||
      !plainField(value)
    ) {
      throw new Error(
        `before ${spec.name}: published site already formats: ${value}`,
      );
    }
  } else {
    const value = await readSettled(
      field,
      (current) => current === spec.shown,
    );
    if (value !== spec.shown) {
      throw new Error(`${spec.name} expected ${spec.shown} but saw ${value}`);
    }
    await expectAutocompleteOff(field, spec.name);
    if (spec.inputMode) {
      await expectInputMode(field, spec.name, spec.inputMode);
      await shoot(`${prefix}-keyboard`, { keepKeyboard: true });
    }
  }
  await shoot(`${prefix}-formatted`);

  if (!plain) {
    const before = await field.inputValue();
    await field.pressSequentially(spec.junk, { delay: 30 });
    let after = await readStable(field);
    if (after.includes(spec.junk) || after !== before) {
      throw new Error(
        `${spec.name} accepted junk ${JSON.stringify(spec.junk)}: ${after}`,
      );
    }
    if (slug === "licence") {
      await field.press("End");
      await field.pressSequentially("9", { delay: 30 });
      after = await readStable(field);
      if (after.length > before.length || after !== before) {
        throw new Error(
          `${spec.name} accepted extra length: before ${before} after ${after}`,
        );
      }
    }
    await shoot(`${prefix}-reject`);
  }
}

async function captureFields(page, dir, phase) {
  await openTyped(page, PACKS[0]);
  const number = await revealField(page, "Add number", /^Number$/);
  await revealSecret(page, number, "number");
  await captureFieldEvidence(page, dir, phase, "card", number, {
    name: "card number",
    partial: CARD_DIGITS.slice(0, 10),
    raw: CARD_DIGITS,
    shown: CARD_GROUPS,
    inputMode: "numeric",
    junk: "x",
  });
  await leaveEditorWithoutKeep(page);

  await openTyped(page, PACKS[1]);
  const iban = await revealField(page, "Add iban", /^IBAN$/);
  await revealSecret(page, iban, "iban");
  await captureFieldEvidence(page, dir, phase, "iban", iban, {
    name: "IBAN",
    partial: IBAN_RAW.slice(0, 10),
    raw: IBAN_RAW,
    shown: IBAN_GROUPS,
    inputMode: null,
    junk: "!",
  });
  await leaveEditorWithoutKeep(page);

  await openTyped(page, PACKS[2]);
  const country = await firstVisible(page.getByLabel(/Issuing country/));
  await country.waitFor(PATIENCE);
  const tag = await country.evaluate((element) => element.tagName);
  if (tag === "SELECT") await country.selectOption("US");
  else await country.fill("US");
  if (phase === "after") {
    const regionAdd = page.getByRole("button", {
      name: "Add issuing state or province",
      exact: true,
    });
    if (await visible(regionAdd)) {
      await clickFirstVisible(regionAdd);
      const region = await firstVisible(
        page.getByLabel(/^Issuing state or province$/),
      );
      await region.waitFor(PATIENCE);
      await region.fill("California");
    }
  }
  const licence = await revealField(
    page,
    "Add licence number",
    /^Licence number$/,
  );
  await revealSecret(page, licence, "licence number");
  await captureFieldEvidence(page, dir, phase, "licence", licence, {
    name: "licence",
    partial: LICENCE_RAW.slice(0, 4),
    raw: LICENCE_RAW,
    shown: LICENCE_SHOWN,
    inputMode: null,
    junk: "@",
  });
  await leaveEditorWithoutKeep(page);

  await openTyped(page, PACKS[3]);
  const phoneField = await revealField(page, "Add telephone", /^Telephone/);
  await captureFieldEvidence(page, dir, phase, "phone", phoneField, {
    name: "phone",
    partial: PHONE_RAW.slice(0, 6),
    raw: PHONE_RAW,
    shown: PHONE_GROUPS,
    inputMode: "tel",
    junk: "a",
  });
  await leaveEditorWithoutKeep(page);
}

async function walkDevice(url, profile, device) {
  const options = { ...devices[device.name] };
  delete options.defaultBrowserType;
  const userDataDir = fs.mkdtempSync("/tmp/ff-sweep-");
  const context = await webkit.launchPersistentContext(userDataDir, options);
  const page = await context.newPage();
  page.on("pageerror", (error) => {
    console.error(`pageerror: ${error.message}`);
  });
  const dir = shotDir(profile, device.folder);
  fs.mkdirSync(dir, { recursive: true });
  try {
    // Long idle so the unlock coach does not cover the door. Tutorials are
    // dismissed below; together they avoid support_provider_missing.
    await installGuideHooks(context, IDLE_GUIDE_MS);
    if (PHASE === "after") await installPasskey(context, page);
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await clearOverlays(page);
    if (PHASE === "before") {
      await enterBefore(page, profile);
    } else {
      await chooseProfile(page, profile);
      await sealVault(page);
    }
    await page
      .waitForFunction(() => navigator.serviceWorker?.controller, null, {
        timeout: 30_000,
      })
      .catch(() => undefined);
    await clearOverlays(page);
    await enableCoreTypes(page);
    await clearOverlays(page);
    if (PHASE === "before") {
      await enableFormatterPacks(page).catch((error) => {
        console.log(`before: item types skipped (${error.message})`);
      });
    } else {
      await enableFormatterPacks(page);
    }
    await clearOverlays(page);
    await captureFields(page, dir, PHASE);
    console.log(`OK ${PHASE}/${profile} ${device.name} → ${dir}`);
  } finally {
    await context.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
}

let served = null;
try {
  const origin = PHASE === "after" ? null : PRODUCTION_URL;
  if (PHASE === "after") {
    served = await serveLoopbackDist({ dist, base, host: "localhost" });
  }
  for (const profile of profiles) {
    for (const device of DEVICES) {
      await walkDevice(served ? served.href : origin, profile, device);
    }
  }
  console.log(`OK ${PHASE} → ${SCREENSHOT_ROOT}`);
} catch (error) {
  console.error(`FAIL ${PHASE}: ${error.message}`);
  process.exitCode = 1;
} finally {
  if (served) await served.close();
}
