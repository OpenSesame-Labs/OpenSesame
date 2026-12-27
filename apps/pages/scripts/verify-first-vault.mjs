#!/usr/bin/env node

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium, devices } from "@playwright/test";
/**
 * Could a person who has never seen this app get a vault? (ADR 0232)
 *
 * The walk knows nothing about the product. It presses the one main button on
 * the screen, reads what the page says, types where it is asked to, and fails
 * unless that ends inside an open vault that opens again after a reload. It
 * runs as a person's browser does: guided tours on (`navigator.webdriver`
 * turns them off for every other gate), and with the service worker arriving
 * while they are typing, because a first visit that reloads itself throws
 * their password away.
 *
 *   VITE_BASE=/OpenSesame/ npm run build -w @opensesame/pages
 *   npm run verify:first-vault -w @opensesame/pages
 *
 * FIRST_VAULT_URL walks a deployed site instead of the local build.
 * FIRST_VAULT_OUT keeps screenshots.
 */
import { continueWithoutBackup } from "./lib/front-door.mjs";
import { serve } from "./lib/push-worker-harness.mjs";

const dist = path.resolve(
  import.meta.dirname,
  "..",
  process.env.PAGES_VERIFY_DIST ?? "dist",
);
const base = process.env.VITE_BASE ?? "/OpenSesame/";
const out = process.env.FIRST_VAULT_OUT;
const deployed = process.env.FIRST_VAULT_URL;
if (!deployed && !fs.existsSync(path.join(dist, "index.html"))) {
  console.error(`no build at ${dist} — run the pages build first`);
  process.exit(2);
}
if (out) fs.mkdirSync(out, { recursive: true });

// Four walks share the machine, so a slow one is not a broken one.
const PATIENCE = { timeout: 90_000 };
const PASSWORD = "copper lantern meadow";
const NEXT = "velvet harbour thistle";
const SMALL = { viewport: { width: 320, height: 568 }, hasTouch: true };
const WALKS = [
  { name: "desktop", workerDelay: 0 },
  { name: "desktop-slow-worker", workerDelay: 2500 },
  { name: "phone", device: devices["iPhone 13"], workerDelay: 1200 },
  { name: "small-phone", device: SMALL, workerDelay: 400 },
];

const server = deployed ? null : await serve(dist, base, null);
const url = deployed ?? `http://127.0.0.1:${server.address().port}${base}`;
const browser = await chromium.launch({
  executablePath: process.env.PLAYWRIGHT_CHROMIUM || undefined,
  proxy:
    deployed && process.env.HTTPS_PROXY
      ? { server: process.env.HTTPS_PROXY }
      : undefined,
});

async function shot(page, walk, name) {
  if (out)
    await page.screenshot({ path: path.join(out, `${walk.name}-${name}.png`) });
}

/** Every solid (main) button in view, by the words on it. */
const mainButtons = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll("button")]
      .filter((node) => {
        const box = node.getBoundingClientRect();
        return (
          node.classList.contains("plain-key") &&
          box.width > 0 &&
          !node.closest("[inert]")
        );
      })
      .map((node) => node.textContent.trim()),
  );

const noTour = async (page, when) =>
  assert.equal(await page.locator(".coach").count(), 0, `no tour ${when}`);

/** Press the button with nothing typed, then with a word that is too short. */
async function makeMistakes(page, press) {
  const said = page.locator(".door__problem").first();
  await press();
  await said.waitFor({ timeout: 5000 });
  const password = page.getByLabel("Password", { exact: true });
  await password.fill("sunny");
  await press();
  await said.waitFor({ timeout: 5000 });
  assert.ok(
    await said.evaluate((node) => {
      const box = node.getBoundingClientRect();
      return box.top >= 0 && box.bottom <= innerHeight;
    }),
    "the reason is on the screen, beside the field it is about",
  );
}

async function create(page, walk) {
  await page
    .getByRole("heading", { level: 1, name: "Create your vault" })
    .waitFor(PATIENCE);
  await page.waitForTimeout(1500);
  await noTour(page, "over the create page");
  assert.deepEqual(await mainButtons(page), ["Create my vault"]);
  await shot(page, walk, "1-create");
  const button = page.getByRole("button", { name: "Create my vault" });
  const press = () => (walk.device ? button.tap() : button.click());
  await makeMistakes(page, press);
  await shot(page, walk, "2-too-short");

  const password = page.getByLabel("Password", { exact: true });
  const again = page.getByLabel("Type it again", { exact: true });
  await password.fill("");
  // As slowly as a person, so a delayed worker lands in the middle of it.
  await password.pressSequentially(PASSWORD, { delay: 110 });
  assert.equal(await password.inputValue(), PASSWORD, "typing is not lost");
  await again.pressSequentially(PASSWORD, { delay: 60 });
  await page.waitForTimeout(800);
  assert.equal(await again.inputValue(), PASSWORD, "typing is not lost");
  await press();
}

/** Printed, the page is the sheet's first sentence and the key, nothing else. */
async function onPaper(page, key) {
  await page.emulateMedia({ media: "print" });
  const printed = await page.evaluate(() => {
    const seen = [];
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) {
      const { parentElement: owner, data } = walk.currentNode;
      if (data.trim() && owner.checkVisibility({ visibilityProperty: true }))
        seen.push(data);
    }
    return seen.join(" ");
  });
  await page.emulateMedia({ media: "screen" });
  const bare = (text) => text.replace(/\s/g, "");
  const sentence = await page
    .locator(".recovery-offer > p")
    .first()
    .innerText();
  assert.equal(bare(printed), bare(sentence + key), "paper has the key only");
}

async function keepTheRecoveryKey(page, walk) {
  const sheet = page.getByRole("dialog", { name: "Save your recovery key" });
  await sheet.waitFor(PATIENCE);
  await noTour(page, "over the recovery key");
  await shot(page, walk, "3-recovery");
  assert.deepEqual(await mainButtons(page), ["I’ve saved it"]);
  const shown = sheet.locator(".recovery-offer__key[aria-busy=false]");
  await shown.waitFor(PATIENCE);
  const key = await shown.innerText();
  await onPaper(page, key);
  await sheet.getByRole("button", { name: "I’ve saved it" }).click();
  await continueWithoutBackup(page);
  await sheet.waitFor({ state: "detached", timeout: 10_000 });
  return key;
}

const vaultOpen = (page) =>
  page
    .getByRole("button", { name: "Lock vault" })
    .locator("visible=true")
    .first()
    .waitFor(PATIENCE);

/** The vault is really kept: the password opens it on the next visit. */
async function comeBack(page, walk, password = PASSWORD) {
  await page.reload({ waitUntil: "domcontentloaded" });
  const field = page.getByLabel(/password/i).first();
  await field.waitFor(PATIENCE);
  await shot(page, walk, "5-coming-back");
  await page.waitForTimeout(1500);
  await noTour(page, "over the unlock page");
  await field.fill(password);
  await field.press("Enter");
  await vaultOpen(page);
}

/** A tour may open by itself in an open vault; this person closes it. */
async function leaveTheTour(page) {
  const tour = page.getByRole("button", { name: "Exit tutorial" });
  await tour.waitFor({ timeout: 8_000 }).then(
    () => tour.click(),
    () => {},
  );
}

/** What they came for: one login, kept, and its password on the clipboard. */
async function saveTheFirstLogin(page, walk) {
  await leaveTheTour(page);
  await page.getByRole("link", { name: "Add your first password" }).click();
  const name = page.getByRole("textbox", { name: "Name", exact: true });
  const user = page.getByRole("textbox", { name: "Username / ID" });
  await name.waitFor(PATIENCE);
  await shot(page, walk, "8-first-login");
  assert.equal(await name.inputValue(), "", "no invented name to delete");
  assert.equal(await user.inputValue(), "", "no invented user name either");
  await name.fill("Webmail");
  await user.fill("someone@example.com");
  await page.getByRole("button", { name: "Save item", exact: true }).click();
  await page.getByRole("button", { name: "Copy password" }).click();
  await page.getByText("password copied to the clipboard").waitFor(PATIENCE);
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  assert.ok(copied.length >= 12, "a strong password was made and copied");
  await shot(page, walk, "9-copied");
}

/**
 * They forget the password. The question that says so leads to the key they
 * wrote down, not to deleting; then Settings takes a new password, and that
 * one opens the vault.
 */
async function forgetThePassword(page, walk, key) {
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "Forgotten how to unlock?" }).click();
  await shot(page, walk, "6-forgotten");
  await page.getByRole("button", { name: "Use my recovery key" }).click();
  const field = page.getByRole("textbox", { name: "Recovery key" });
  await field.fill(key.replace(/\s/g, ""));
  await field.press("Enter");
  await vaultOpen(page);

  await page.goto(new URL("settings/security", url).href, {
    waitUntil: "domcontentloaded",
  });
  await page.getByRole("tab", { name: "Recovery key" }).click();
  await field.fill(key.replace(/\s/g, ""));
  await field.press("Enter");
  await vaultOpen(page);
  await leaveTheTour(page);
  const row = page
    .locator("#unlock-methods .sw", { hasText: /^Password/ })
    .first();
  await row.getByRole("button", { name: "Change" }).click();
  const sheet = page.getByRole("dialog", { name: "Password" });
  await sheet.getByLabel("New password").fill(NEXT);
  await sheet.getByLabel("Type it again").fill(NEXT);
  await shot(page, walk, "7-change");
  await sheet.getByRole("button", { name: "Change password" }).click();
  await sheet.waitFor({ state: "detached", timeout: 30_000 });
  await comeBack(page, walk, NEXT);
}

async function walkOnce(walk) {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    ...walk.device,
    ignoreHTTPSErrors: Boolean(deployed),
    permissions: ["clipboard-read", "clipboard-write"],
  });
  const errors = [];
  try {
    await context.addInitScript(() => {
      Object.defineProperty(navigator, "webdriver", { get: () => false });
      const key = "__loads";
      sessionStorage.setItem(
        key,
        String(Number(sessionStorage.getItem(key)) + 1),
      );
    });
    // Registration waits, in the page: a worker script bypasses routing.
    await context.addInitScript((delay) => {
      const { register } = ServiceWorkerContainer.prototype;
      ServiceWorkerContainer.prototype.register = async function (...args) {
        await new Promise((resolve) => setTimeout(resolve, delay));
        return register.apply(this, args);
      };
    }, walk.workerDelay);
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await create(page, walk);
    const key = await keepTheRecoveryKey(page, walk);
    assert.ok(key.replace(/\s/g, "").length >= 32, "a recovery key was shown");
    await vaultOpen(page);
    await page.waitForFunction(() => navigator.serviceWorker.controller, null, {
      timeout: 30_000,
    });
    await page.waitForTimeout(500);
    await shot(page, walk, "4-open");
    assert.equal(
      await page.evaluate(() => Number(sessionStorage.getItem("__loads"))),
      1,
      "the first visit never reloads itself",
    );
    await comeBack(page, walk);
    await saveTheFirstLogin(page, walk);
    await forgetThePassword(page, walk, key);
    assert.deepEqual(errors, [], "no page errors");
    console.log(`PASS ${walk.name}: a first-time visitor has a vault`);
  } catch (error) {
    console.error(`FAIL ${walk.name}: ${error.message}`);
    for (const page of context.pages()) {
      await shot(page, walk, "failure").catch(() => {});
      const said = await page
        .locator("body")
        .innerText()
        .catch(() => "");
      const shown = said
        .replace(/\s+/g, " ")
        .replace(/(?:\b[0-9A-Z]{4}\b[ -]?){4,}/g, "[key] ");
      console.error(`  ${page.url()} showed: ${shown}`);
    }
    if (errors.length) console.error(`  page errors: ${errors.join(" | ")}`);
    process.exitCode = 1;
  } finally {
    await context.close();
  }
}

try {
  await Promise.all(WALKS.map(walkOnce));
} finally {
  await browser.close();
  server?.close();
}
