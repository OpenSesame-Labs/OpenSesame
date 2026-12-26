#!/usr/bin/env node
/**
 * Could a person who has never seen this app get a vault?
 *
 * The walk knows nothing about the product. It takes Set up your own, then
 * either Default or Skip all (Skip all applies Default), and seals with a
 * passkey. A virtual authenticator answers the ceremony the way the other
 * passkey walks do. It fails unless that ends inside an open vault that
 * opens again after a reload.
 *
 * It runs as a person's browser does: guided tours on (`navigator.webdriver`
 * turns them off for every other gate), and with the service worker arriving
 * while they are choosing, because a first visit that reloads itself throws
 * the ceremony away.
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
import { chromium, devices, webkit } from "@playwright/test";
import { stubPrfResults } from "./lib/auth-flow-harness.mjs";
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
// Chromium gate-only waits this long for credentials.create to fail.
const GATE_REJECTION_MS = 15_000;
// WebKit often never rejects credentials.create. Abort that request, then
// give the failure UI a short window. If the line is still absent, wait the
// Chromium window. An aborted create without that line fails the walk.
const WEBKIT_GATE_ABORT_MS = 400;
const WEBKIT_GATE_REJECTION_MS = 2_000;
const SMALL = { viewport: { width: 320, height: 568 }, hasTouch: true };
const WALKS = [
  { name: "desktop-default", workerDelay: 0, setup: "default" },
  { name: "desktop-skip", workerDelay: 2500, setup: "skip" },
  {
    name: "phone-default",
    device: devices["iPhone 13"],
    workerDelay: 1200,
    setup: "default",
  },
  { name: "small-phone-skip", device: SMALL, workerDelay: 400, setup: "skip" },
  {
    name: "webkit-iphone-seal",
    device: devices["iPhone 13"],
    workerDelay: 0,
    setup: "default",
    gateOnly: true,
    engine: "webkit",
  },
];

/**
 * Platform authenticator for a first vault. Same CDP options the passkey
 * walks use (`auth-flow-passkey.mjs`, `quorum-browser-rig` AUTHENTICATOR):
 * ctap2.1, user verified, presence simulated, resident key, and PRF so the
 * seal can finish on "This device".
 */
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

const server = deployed
  ? null
  : await serve(dist, base, null, null, "localhost");
// WebAuthn RP id must be a DNS name — loopback IPs disable the passkey seal.
// The listen socket uses the same `localhost` name so a browser that
// resolves it to the v6 loopback still reaches the server.
const url = deployed ?? `http://localhost:${server.address().port}${base}`;
function launchBrowser(engine) {
  if (engine === "webkit") {
    return webkit.launch({
      proxy:
        deployed && process.env.HTTPS_PROXY
          ? { server: process.env.HTTPS_PROXY }
          : undefined,
    });
  }
  return chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM || undefined,
    proxy:
      deployed && process.env.HTTPS_PROXY
        ? { server: process.env.HTTPS_PROXY }
        : undefined,
  });
}

async function shot(page, walk, name) {
  if (out)
    await page.screenshot({ path: path.join(out, `${walk.name}-${name}.png`) });
}

const noTour = async (page, when) =>
  assert.equal(await page.locator(".coach").count(), 0, `no tour ${when}`);

async function press(walk, locator) {
  if (walk.device) await locator.tap();
  else await locator.click();
}

/** First-visit offers sit over the roads and would take the click. */
async function dismissOffers(page) {
  const buttons = [
    page.getByRole("button", { name: /^Dismiss offer:/ }),
    page.getByRole("button", { name: "Not now", exact: true }),
  ];
  for (const dismiss of buttons) {
    for (let guard = 0; guard < 4; guard += 1) {
      const visible = await dismiss
        .first()
        .isVisible()
        .catch(() => false);
      if (!visible) break;
      await dismiss.first().click();
    }
  }
}

/** Set up your own, then Default or Skip all. Both land on the passkey seal. */
async function chooseSetup(page, walk) {
  const setup = page.getByRole("button", {
    name: "Set up your own",
    exact: true,
  });
  // An offer can cover the road on a phone before the button is reachable.
  const started = Date.now();
  while (Date.now() - started < PATIENCE.timeout) {
    await dismissOffers(page);
    if (await setup.isVisible().catch(() => false)) break;
    await page.waitForTimeout(250);
  }
  await setup.waitFor(PATIENCE);
  await page.waitForTimeout(1500);
  await noTour(page, "over the front door");
  assert.equal(
    await page.getByLabel("Password", { exact: true }).count(),
    0,
    "the door is not a password form",
  );
  await shot(page, walk, "1-door");
  await dismissOffers(page);
  await press(walk, setup);

  const lead = page.getByRole("button", { name: "Default", exact: true });
  await lead.waitFor(PATIENCE);
  await shot(page, walk, "2-setup");
  await dismissOffers(page);
  const choice =
    walk.setup === "skip"
      ? page.getByRole("button", { name: "Skip all", exact: true })
      : lead;
  await press(walk, choice);
}

/** Loopback dev host: passkey host check must be accepted before the seal enables. */
async function acceptLoopbackPasskeyHost(page, walk) {
  const proceed = page.getByRole("button", {
    name: "Continue on localhost",
    exact: true,
  });
  if (await proceed.isVisible().catch(() => false)) {
    await press(walk, proceed);
  }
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

async function sealWithPasskey(page, walk) {
  const seal = page.getByRole("button", {
    name: "Create vault with passkey",
    exact: true,
  });
  const hostReady = Date.now();
  while (Date.now() - hostReady < PATIENCE.timeout) {
    await acceptLoopbackPasskeyHost(page, walk);
    if (await seal.isVisible().catch(() => false)) {
      const disabled = await seal.isDisabled().catch(() => true);
      if (!disabled) break;
    }
    await page.waitForTimeout(250);
  }
  await seal.waitFor(PATIENCE);
  await noTour(page, "over the passkey seal");
  await shot(page, walk, "3-seal");
  // As slowly as a person, so a delayed worker lands before the ceremony.
  await page.waitForTimeout(800);
  await press(walk, seal);

  const sheet = page.getByRole("dialog", { name: "Save your recovery key" });
  await sheet.waitFor(PATIENCE);
  await noTour(page, "over the recovery key");
  const shown = sheet.locator(".recovery-offer__key[aria-busy=false]");
  await shown.waitFor(PATIENCE);
  const key = (await shown.innerText()).trim();
  assert.ok(
    key.replace(/\s/g, "").length >= 32,
    "recovery key must be shown before dismiss",
  );
  await onPaper(page, key);
  await shot(page, walk, "4-recovery");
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

async function dismissTutorial(page) {
  const tour = page.getByRole("button", { name: "Exit tutorial" });
  if (await tour.isVisible().catch(() => false)) await tour.click();
}

/** The offered recovery key really opens the vault after reload. */
async function proveRecoveryKey(page, walk, key) {
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForTimeout(1500);
  await dismissTutorial(page);
  await page.getByRole("button", { name: "Forgotten how to unlock?" }).click();
  await shot(page, walk, "4b-forgotten");
  await page.getByRole("button", { name: "Use my recovery key" }).click();
  const field = page.getByRole("textbox", { name: "Recovery key" });
  await field.fill(key.replace(/\s/g, ""));
  await field.press("Enter");
  await vaultOpen(page);
}

/** The vault is really kept: the same passkey opens it on the next visit. */
async function comeBack(page, walk) {
  await page.reload({ waitUntil: "domcontentloaded" });
  const unlock = page.getByRole("button", {
    name: "Unlock with passkey",
    exact: true,
  });
  await unlock.waitFor(PATIENCE);
  await shot(page, walk, "5-coming-back");
  await page.waitForTimeout(1500);
  await dismissTutorial(page);
  await press(walk, unlock);
  await vaultOpen(page);
}

async function addVaultAuthenticator(context, page) {
  const cdp = await context.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: VAULT_AUTHENTICATOR,
  });
}

/** `.unlock__said` next to the passkey seal, not a leftover elsewhere. */
function passkeySealSaid() {
  const button = document.querySelector(
    'button[aria-label*="Create vault with passkey"]',
  );
  const root =
    button instanceof Element
      ? button.closest(".unlock__seal-actions") ||
        button.closest("form") ||
        document
      : document;
  return (root.querySelector(".unlock__said")?.textContent ?? "").trim();
}

/**
 * True once this click's create has failed and the seal can be tried again.
 * `priorSaid` is the seal's line from immediately before the click. A stale
 * `.unlock__said` — on this form or left elsewhere — must not pass the gate
 * in the frames before this attempt paints its own failure.
 *
 * Self-contained: Playwright serializes this function into the page, so it
 * cannot call `passkeySealSaid`. Keep the root lookup in step with that helper.
 */
function passkeyCreateFailed(priorSaid) {
  // Contains, same as the unit test's aria-label check. An exact
  // attribute match misses a label that also carries a reason.
  const button = document.querySelector(
    'button[aria-label*="Create vault with passkey"]',
  );
  if (!(button instanceof HTMLButtonElement)) return false;
  if (button.getAttribute("aria-busy") === "true") return false;
  if (typeof priorSaid !== "string") return false;
  const root =
    button.closest(".unlock__seal-actions") ||
    button.closest("form") ||
    document;
  const said = (root.querySelector(".unlock__said")?.textContent ?? "").trim();
  if (!said) return false;
  return said !== priorSaid;
}

/**
 * WebKit gate-only: abort credentials.create quickly. The failure sentence
 * still has to appear. A quiet abort fails the walk. Launch options are
 * untouched.
 */
async function armWebkitCreateAbort(page) {
  await page.evaluate((abortMs) => {
    const credentials = navigator.credentials;
    if (!credentials) return;
    const create = credentials.create.bind(credentials);
    // The page's create signal still has to abort the request when
    // AbortSignal.any is missing. A timer-only signal would ignore it.
    const combine = (pageSignal, timerSignal) => {
      if (typeof AbortSignal.any === "function") {
        return AbortSignal.any([pageSignal, timerSignal]);
      }
      const merged = new AbortController();
      const follow = (signal) => {
        if (signal.aborted) {
          if (!merged.signal.aborted) merged.abort(signal.reason);
          return;
        }
        signal.addEventListener(
          "abort",
          () => {
            if (!merged.signal.aborted) merged.abort(signal.reason);
          },
          { once: true },
        );
      };
      follow(pageSignal);
      follow(timerSignal);
      return merged.signal;
    };
    credentials.create = (options) => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), abortMs);
      const own = options?.signal;
      const signal = own ? combine(own, controller.signal) : controller.signal;
      return Promise.resolve(create({ ...options, signal })).finally(() =>
        clearTimeout(timer),
      );
    };
  }, WEBKIT_GATE_ABORT_MS);
}

/** Playwright's missing-browser error. Anything else is a real failure. */
function missingWebkitExecutable(error) {
  const message = error instanceof Error ? error.message : String(error);
  return /executable doesn't exist/i.test(message);
}

async function walkOnce(walk) {
  const engine = walk.engine ?? "chromium";
  let browser;
  let context;
  const errors = [];
  try {
    try {
      browser = await launchBrowser(engine);
    } catch (launchError) {
      // Launch only. Assertion failures stay failures. A missing WebKit
      // install is logged, then fails the walk. Do not rerun it on Chromium
      // under the WebKit name. The merge stays red until WebKit actually
      // launches.
      if (
        walk.gateOnly &&
        engine === "webkit" &&
        missingWebkitExecutable(launchError)
      ) {
        const message =
          launchError instanceof Error
            ? launchError.message
            : String(launchError);
        console.log(
          `SKIP ${walk.name}: WebKit browser is not installed (${message}).`,
        );
        throw new Error(
          "WebKit browser is not installed; the merge gate requires a WebKit attempt",
        );
      }
      throw launchError;
    }
    context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      ...walk.device,
      ignoreHTTPSErrors: Boolean(deployed),
    });
    // Playwright WebKitGTK rejects navigator.storage.getDirectory with
    // UnknownError. Once the at-rest key is durable that rejection aborts
    // boot, so the door never appears. Hiding the method is the no-OPFS
    // path: the walk stays in memory and still reaches the passkey seal.
    if (engine === "webkit") {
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
    if (engine === "chromium" && !walk.gateOnly) {
      await stubPrfResults(page);
    }
    page.on("pageerror", (error) => errors.push(error.message));
    // Chromium CDP would finish the seal. A gate-only walk must see the
    // passkey screen after create fails, so it never gets an authenticator.
    if (engine === "chromium" && !walk.gateOnly) {
      await addVaultAuthenticator(context, page);
    }
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await chooseSetup(page, walk);
    if (walk.gateOnly) {
      const seal = page.getByRole("button", {
        name: "Create vault with passkey",
        exact: true,
      });
      await seal.waitFor(PATIENCE);
      const noPasswordCreate = async () => {
        assert.equal(
          await page.getByLabel("Type it again", { exact: true }).count(),
          0,
          "no repeat-password field on passkey seal",
        );
        assert.equal(
          await page.getByLabel("Password", { exact: true }).count(),
          0,
          "passkey failure must not offer password vault create",
        );
        assert.equal(
          await page
            .getByRole("heading", {
              level: 1,
              name: "Create your vault",
            })
            .count(),
          0,
          "no legacy password create heading",
        );
      };
      await dismissOffers(page);
      await noPasswordCreate();
      // Loopback keeps the seal disabled until the host check is accepted.
      // Same helper the full seal walk uses, before the button is expected
      // to enable.
      const hostReady = Date.now();
      while (Date.now() - hostReady < PATIENCE.timeout) {
        await acceptLoopbackPasskeyHost(page, walk);
        if (await seal.isEnabled().catch(() => false)) break;
        await page.waitForTimeout(250);
      }
      assert.equal(
        await seal.isEnabled().catch(() => false),
        true,
        "passkey seal enables on localhost",
      );
      // Chromium rejects create with no authenticator. WebKit may never
      // reject, so abort that request. A missing failure line fails the walk.
      if (engine === "webkit") await armWebkitCreateAbort(page);
      const saidBeforeCreate = await page.evaluate(passkeySealSaid);
      await press(walk, seal);
      if (engine === "webkit") {
        const rejected = await page
          .waitForFunction(passkeyCreateFailed, saidBeforeCreate, {
            timeout: WEBKIT_GATE_REJECTION_MS,
          })
          .then(() => true)
          .catch(() => false);
        if (!rejected) {
          // Same failure-line check the Chromium gate uses. A create that
          // started and then aborted still has to show the line. If it
          // stays absent, this wait fails the walk.
          await page.waitForFunction(passkeyCreateFailed, saidBeforeCreate, {
            timeout: GATE_REJECTION_MS,
          });
        }
      } else {
        // Wait for the error and a retryable seal — not PATIENCE on the
        // button, which is how a finished seal would look if it came back.
        await page.waitForFunction(passkeyCreateFailed, saidBeforeCreate, {
          timeout: GATE_REJECTION_MS,
        });
      }
      await noPasswordCreate();
      assert.deepEqual(errors, [], "no page errors");
      console.log(
        `PASS ${walk.name}: passkey seal screen stays passkey-only after failed create`,
      );
      return;
    }
    const recoveryKey = await sealWithPasskey(page, walk);
    await vaultOpen(page);
    await page.waitForFunction(() => navigator.serviceWorker.controller, null, {
      timeout: 30_000,
    });
    await page.waitForTimeout(500);
    await shot(page, walk, "6-open");
    assert.equal(
      await page.evaluate(() => Number(sessionStorage.getItem("__loads"))),
      1,
      "the first visit never reloads itself",
    );
    await proveRecoveryKey(page, walk, recoveryKey);
    await comeBack(page, walk);
    assert.deepEqual(errors, [], "no page errors");
    console.log(
      `PASS ${walk.name}: a first-time visitor has a vault (${walk.setup} → passkey)`,
    );
  } catch (error) {
    console.error(`FAIL ${walk.name}: ${error.message}`);
    if (context) {
      for (const page of context.pages()) {
        await shot(page, walk, "failure").catch(() => {});
        const title = await page.title().catch(() => "(unknown)");
        console.error(`  failure url: ${page.url()} title: ${title}`);
      }
    }
    if (errors.length) console.error(`  page errors: ${errors.join(" | ")}`);
    process.exitCode = 1;
  } finally {
    await context?.close().catch(() => undefined);
    await browser?.close().catch(() => undefined);
  }
}

let hadFailure = false;
for (const walk of WALKS) {
  const before = process.exitCode;
  await walkOnce(walk);
  if (process.exitCode && process.exitCode !== before) hadFailure = true;
}
if (hadFailure) process.exitCode = 1;
server?.close();
