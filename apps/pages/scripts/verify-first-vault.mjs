#!/usr/bin/env node
/**
 * Could a person who has never seen this app get a vault? (ADR 0232)
 *
 * The walk knows nothing about the product. It presses the one main button on
 * the screen, reads what the page says, types where it is asked to, and fails
 * unless that ends inside an open vault that opens again after a reload. It
 * runs as a person's browser does: guided tours on (`navigator.webdriver`
 * turns them off for every other gate), and with the service worker arriving
 * while they seal, because a first visit that reloads itself drops the ceremony.
 *
 *   VITE_BASE=/OpenSesame/ npm run build -w @opensesame/pages
 *   npm run verify:first-vault -w @opensesame/pages
 *
 * FIRST_VAULT_URL walks a deployed site instead of the local build.
 * FIRST_VAULT_OUT keeps screenshots.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium, devices } from "@playwright/test";
import { addTutorialAuthenticator } from "./lib/auth-flow-passkey.mjs";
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
const SMALL = { viewport: { width: 320, height: 568 }, hasTouch: true };
const WALKS = [
  { name: "desktop", workerDelay: 0 },
  // The worker is held until the seal is in flight, then lands during it.
  // The beat stays under a virtual authenticator's makeVault: 40–80ms used
  // to finish the ceremony before the arrival was recorded.
  { name: "desktop-slow-worker", workerDelay: 10 },
  { name: "phone", device: devices["iPhone 13"], workerDelay: 8 },
  { name: "small-phone", device: SMALL, workerDelay: 5 },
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

async function create(page, context, walk) {
  await addTutorialAuthenticator(context, page, true);
  await page
    .getByRole("heading", { level: 1, name: "Create your vault" })
    .waitFor(PATIENCE);
  await page.waitForTimeout(1500);
  await noTour(page, "over the create page");
  assert.deepEqual(await mainButtons(page), ["Create my vault"]);
  await shot(page, walk, "1-create");
  const button = page.getByRole("button", { name: "Create my vault" });
  // Click now. A delayed worker is waiting for this ceremony, not the other way around.
  await (walk.device ? button.tap() : button.click());
  if (walk.workerDelay > 0) await assertNoReloadDuringCeremony(page);
}

/** The worker's arrival during the seal must not reload the page. */
async function assertNoReloadDuringCeremony(page) {
  await page.waitForFunction(() => globalThis.__swArrived === true, null, {
    timeout: 30_000,
  });
  assert.equal(
    await page.evaluate(() => globalThis.__sealClicked),
    true,
    "the ceremony window opened on the seal click, not a pre-click busy flash",
  );
  assert.equal(
    await page.evaluate(() => globalThis.__swDuringCeremony),
    true,
    "the worker arrives during the ceremony",
  );
  await page.waitForFunction(() => navigator.serviceWorker.controller, null, {
    timeout: 30_000,
  });
  await page.waitForTimeout(500);
  assert.equal(
    await page.evaluate(() => Number(sessionStorage.getItem("__loads"))),
    1,
    "a reload during the ceremony is held",
  );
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
  await sheet.waitFor({ state: "detached", timeout: 10_000 });
  return key;
}

const vaultOpen = (page) =>
  page
    .getByRole("button", { name: "Lock vault" })
    .locator("visible=true")
    .first()
    .waitFor(PATIENCE);

/** The vault is really kept: the passkey opens it on the next visit. */
async function comeBack(page, walk) {
  await page.reload({ waitUntil: "domcontentloaded" });
  const button = page.getByRole("button", { name: "Unlock with passkey" });
  await button.waitFor(PATIENCE);
  await shot(page, walk, "5-coming-back");
  await page.waitForTimeout(1500);
  await noTour(page, "over the unlock page");
  await (walk.device ? button.tap() : button.click());
  await vaultOpen(page);
}

/**
 * They need the key they wrote down. The question that says so leads to that
 * key, not to deleting.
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
}

async function walkOnce(walk) {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    ...walk.device,
    ignoreHTTPSErrors: Boolean(deployed),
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
    // Registration waits until the seal is in flight, then a short beat.
    // A worker script bypasses routing, so the delay lives in the page.
    await context.addInitScript((delay) => {
      const { register } = ServiceWorkerContainer.prototype;
      // The gate opens on the seal's own click. A busy flash before the
      // click (page load, a notice) must not release registration ahead of
      // the ceremony and false-pass the during-ceremony check.
      globalThis.__sealClicked = false;
      document.addEventListener(
        "click",
        (event) => {
          const button = event.target?.closest?.("button");
          if (button && button.textContent?.trim() === "Create my vault") {
            globalThis.__sealClicked = true;
          }
        },
        true,
      );
      // One wait for every register call. A second call must not slip
      // through while the first is still polling for the seal.
      let gate = null;
      const waitForCeremony = () => {
        gate ??= (async () => {
          const start = Date.now();
          // Authenticator setup and the shot run before the click. A 20s
          // poll used to give up, register early, and miss the ceremony.
          // The busy also has to hold one beat after the click: a single
          // sample used to latch on a pre-click flash or a busy gap and
          // skip `delay`, so register ran before the real seal. The hold
          // below is that sustained window.
          let seenBusy = false;
          while (Date.now() - start < 90_000) {
            if (
              globalThis.__sealClicked &&
              document.querySelector('[aria-busy="true"]')
            ) {
              await new Promise((resolve) => setTimeout(resolve, 120));
              if (document.querySelector('[aria-busy="true"]')) {
                seenBusy = true;
                break;
              }
            }
            await new Promise((resolve) => setTimeout(resolve, 20));
          }
          // Record while the seal is still busy. Waiting out `delay` first
          // let makeVault finish, so the flag was false.
          globalThis.__swDuringCeremony = seenBusy;
          if (seenBusy) {
            await new Promise((resolve) => setTimeout(resolve, delay));
          }
        })();
        return gate;
      };
      ServiceWorkerContainer.prototype.register = async function (...args) {
        if (delay > 0) await waitForCeremony();
        const result = await register.apply(this, args);
        globalThis.__swArrived = true;
        return result;
      };
    }, walk.workerDelay);
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await create(page, context, walk);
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
