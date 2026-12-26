#!/usr/bin/env node
/**
 * iPhone Safari (WebKit) create: a cancelled passkey stays on the passkey
 * door. No password field, and no PIN seal, appears after the failure.
 *
 *   VITE_BASE=/OpenSesame/ npm run build -w @opensesame/pages
 *   node apps/pages/scripts/verify-first-vault-webkit.mjs
 *
 * Playwright WebKit has no CDP session, so a virtual authenticator is tried
 * and, when the browser refuses it, the page records `credentials.create`
 * and rejects with NotAllowedError. The recorded `navigator.userActivation`
 * flag is how this walk checks the prompt started inside the tap.
 *
 * This WebKit build's `navigator.storage.getDirectory()` throws UnknownError
 * (no OPFS). The walk installs an in-memory directory only when the native
 * call rejects, so the product boot can reach the door. A build that has
 * OPFS keeps the real one.
 *
 * WEBKIT_CREATE_OUT overrides the screenshot directory.
 *
 * desktop, phone, and small-phone block service workers and assert cancel.
 * desktop-slow-worker allows them and holds `register` until the ceremony is
 * busy, then `workerDelay` milliseconds, matching verify-first-vault.mjs.
 * That walk is not a fourth copy of the cancel-only walks.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { devices, webkit } from "@playwright/test";
import { memoryOpfs } from "./lib/memory-opfs-init.mjs";
import { serve } from "./lib/push-worker-harness.mjs";

const dist = path.resolve(
  import.meta.dirname,
  "..",
  process.env.PAGES_VERIFY_DIST ?? "dist",
);
const base = process.env.VITE_BASE ?? "/OpenSesame/";
const out =
  process.env.WEBKIT_CREATE_OUT ??
  "/cursor/stores/bot/sweep/passkey-seal/screenshots/webkit-create";
const deployed = process.env.WEBKIT_CREATE_URL;
if (!deployed && !fs.existsSync(path.join(dist, "index.html"))) {
  console.error(`no build at ${dist} — run the pages build first`);
  process.exit(2);
}
fs.mkdirSync(out, { recursive: true });

const RETRY = "Passkey was cancelled or timed out. Try again.";
const SMALL = {
  viewport: { width: 320, height: 568 },
  hasTouch: true,
  isMobile: true,
};
const WALKS = [
  {
    name: "desktop",
    workerDelay: 0,
    context: { viewport: { width: 1280, height: 800 } },
  },
  {
    name: "desktop-slow-worker",
    workerDelay: 10,
    context: { viewport: { width: 1280, height: 800 } },
  },
  { name: "phone", workerDelay: 8, context: devices["iPhone 13"] },
  { name: "small-phone", workerDelay: 5, context: SMALL },
];

const server = deployed ? null : await serve(dist, base, null);
// A raw IP is not a WebAuthn relying party. localhost is. The shim expects
// this walk's hostname, which is localhost when the page is served here.
const url = deployed ?? `http://localhost:${server.address().port}${base}`;
const expectedRpId = new URL(url).hostname;

/** Reject create the way a dismissed Safari sheet does, and record the tap. */
function cancelShim() {
  function MockPublicKeyCredential() {}
  MockPublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable = () =>
    Promise.resolve(true);
  MockPublicKeyCredential.isConditionalMediationAvailable = () =>
    Promise.resolve(false);
  MockPublicKeyCredential.getClientCapabilities = () =>
    Promise.resolve({ "extension:prf": true, prf: true });
  const installApi = (target) => {
    try {
      Object.defineProperty(target, "PublicKeyCredential", {
        configurable: true,
        writable: true,
        enumerable: true,
        value: MockPublicKeyCredential,
      });
      return globalThis.PublicKeyCredential === MockPublicKeyCredential;
    } catch {
      return false;
    }
  };
  if (!installApi(globalThis)) installApi(Window.prototype);
  const reject = () =>
    Promise.reject(
      new DOMException(
        "The operation either timed out or was not allowed.",
        "NotAllowedError",
      ),
    );
  const mark = (options) => {
    const selection = options?.publicKey?.authenticatorSelection ?? {};
    globalThis.__passkeyCreate = {
      calls: (globalThis.__passkeyCreate?.calls ?? 0) + 1,
      userActivation: navigator.userActivation?.isActive === true,
      hasUserActivation:
        typeof navigator.userActivation?.isActive === "boolean",
      rpId: options?.publicKey?.rp?.id ?? null,
      timeout: options?.publicKey?.timeout ?? null,
      residentKey: selection.residentKey ?? null,
      userVerification: selection.userVerification ?? null,
      hasPrf: Boolean(options?.publicKey?.extensions?.prf),
    };
  };
  // A getter that reads `navigator.credentials` calls itself. The native
  // container is unused: this walk only records create and cancels it.
  const container = {
    create: (options) => {
      mark(options);
      // A slow worker must see the seal still busy. Rejecting in this turn
      // clears aria-busy before register records the hold.
      if (globalThis.__swHoldCreate !== true) return reject();
      return new Promise((_resolve, deny) => {
        const started = Date.now();
        const tick = () => {
          if (
            globalThis.__swArrived === true ||
            Date.now() - started > 15_000
          ) {
            deny(
              new DOMException(
                "The operation either timed out or was not allowed.",
                "NotAllowedError",
              ),
            );
            return;
          }
          setTimeout(tick, 20);
        };
        tick();
      });
    },
    get: () => reject(),
  };
  const define = (target) =>
    Object.defineProperty(target, "credentials", {
      configurable: true,
      get: () => container,
    });
  try {
    define(navigator);
  } catch {
    define(Navigator.prototype);
  }
}

/**
 * Chromium CDP can install a virtual authenticator. WebKit cannot. Enabling
 * the domain with no authenticator makes `create` fail NotAllowedError,
 * which is the cancel this walk asserts. A present authenticator would
 * succeed and leave the door.
 */
async function armCancel(context, page) {
  try {
    const cdp = await context.newCDPSession(page);
    await cdp.send("WebAuthn.enable", { enableUI: false });
    console.log(
      "cdp: WebAuthn.enable (no virtual authenticator, so create cancels)",
    );
    return "cdp";
  } catch (error) {
    console.log(`cdp unavailable (${error.message}); cancelling via page shim`);
    await page.addInitScript(cancelShim);
    return "shim";
  }
}

const browser = await webkit.launch();

async function shot(page, walk, name) {
  await page.screenshot({ path: path.join(out, `${walk.name}-${name}.png`) });
}

async function assertNoPassword(page, where) {
  // Exact: the import link's accessible name contains "passwords".
  assert.equal(
    await page.getByLabel("Password", { exact: true }).count(),
    0,
    `${where}: no Password field`,
  );
  assert.equal(
    await page.getByLabel("Type it again", { exact: true }).count(),
    0,
    `${where}: no password confirmation`,
  );
  assert.equal(
    await page.getByRole("button", { name: "Use a password instead" }).count(),
    0,
    `${where}: no password door`,
  );
  assert.equal(
    await page.getByText("Master password", { exact: false }).count(),
    0,
    `${where}: no master password`,
  );
  assert.equal(
    await page.locator('input[type="password"]').count(),
    0,
    `${where}: no password input`,
  );
  assert.equal(
    await page.getByRole("tab", { name: "PIN", exact: true }).count(),
    0,
    `${where}: no PIN tab`,
  );
  assert.equal(
    await page.getByLabel("Device PIN", { exact: true }).count(),
    0,
    `${where}: no device PIN`,
  );
  assert.equal(
    await page
      .getByRole("button", { name: "Create vault with PIN", exact: true })
      .count(),
    0,
    `${where}: no PIN seal`,
  );
}

/**
 * Registration waits until the seal is in flight, then a short beat.
 * A worker script bypasses routing, so the delay lives in the page.
 * Same hook as verify-first-vault.mjs.
 */
function delayWorkerRegistration(delay) {
  globalThis.__swHoldCreate = true;
  const { register } = ServiceWorkerContainer.prototype;
  // The gate opens on the seal's own click. A busy flash before the click
  // (page load, a notice) must not release registration ahead of the
  // ceremony and false-pass the during-ceremony check.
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
}

async function walkOnce(walk) {
  const slowWorker = walk.name === "desktop-slow-worker";
  const context = await browser.newContext({
    ...walk.context,
    serviceWorkers: slowWorker ? "allow" : "block",
  });
  const errors = [];
  const consoleErrors = [];
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  await context.addInitScript(memoryOpfs);
  if (slowWorker) {
    await context.addInitScript(() => {
      const key = "__loads";
      sessionStorage.setItem(
        key,
        String(Number(sessionStorage.getItem(key)) + 1),
      );
    });
    await context.addInitScript(delayWorkerRegistration, walk.workerDelay);
  }
  const mode = await armCancel(context, page);
  try {
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await page
      .getByRole("heading", { level: 1, name: "Create your vault" })
      .waitFor({ timeout: 120_000 });
    await assertNoPassword(page, "before create");
    await shot(page, walk, "1-create");
    // A direct click tells us whether this WebKit build marks the tap active.
    // The ceremony has to see the same flag.
    await page.evaluate(() => {
      const probe = document.createElement("button");
      probe.id = "activation-probe";
      probe.type = "button";
      probe.textContent = "probe";
      probe.style.position = "fixed";
      probe.style.top = "4px";
      probe.style.left = "4px";
      probe.style.zIndex = "2147483647";
      probe.style.width = "44px";
      probe.style.height = "44px";
      probe.addEventListener("click", () => {
        globalThis.__activationProbe =
          navigator.userActivation?.isActive === true;
      });
      document.body.appendChild(probe);
    });
    const probe = page.locator("#activation-probe");
    await (walk.context.hasTouch || walk.context.isMobile
      ? probe.tap()
      : probe.click());
    const tapActivates = await page.evaluate(
      () => globalThis.__activationProbe === true,
    );
    await page
      .locator("#activation-probe")
      .evaluate((element) => element.remove());
    const button = page.getByRole("button", { name: "Create my vault" });
    await (walk.context.hasTouch || walk.context.isMobile
      ? button.tap()
      : button.click());
    // Ceremony failures live in the notifications tray, not on the form.
    await page
      .locator('.notice-corner [data-notice-id="create-vault"]', {
        hasText: RETRY,
      })
      .waitFor({ timeout: 20_000 });
    assert.equal(
      await page.locator(".door__problem", { hasText: RETRY }).count(),
      0,
      "cancel is not written on the door form",
    );
    await assertNoPassword(page, "after cancel");
    const heading = page.getByRole("heading", {
      level: 1,
      name: "Create your vault",
    });
    assert.equal(await heading.count(), 1, "still on the passkey create door");
    assert.equal(await button.isDisabled(), false, "retry stays enabled");
    await shot(page, walk, "2-cancelled");
    if (mode === "shim") {
      const seen = await page.evaluate(() => globalThis.__passkeyCreate);
      assert.equal(seen?.calls, 1, "create ran once");
      assert.equal(seen?.rpId, expectedRpId);
      assert.equal(seen?.timeout, 120_000);
      assert.equal(seen?.residentKey, "preferred");
      assert.equal(seen?.userVerification, "required");
      assert.equal(seen?.hasPrf, true);
      if (tapActivates) {
        assert.equal(
          seen.userActivation,
          true,
          "credentials.create ran inside the tap's user activation",
        );
      } else {
        console.log(
          `${walk.name}: this WebKit build did not mark a direct tap active`,
        );
      }
      console.log(
        `activation ${walk.name}: has=${seen.hasUserActivation} active=${seen.userActivation}`,
      );
    }
    if (slowWorker) {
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
      await page.waitForFunction(
        () => navigator.serviceWorker.controller,
        null,
        { timeout: 30_000 },
      );
      await page.waitForTimeout(500);
      assert.equal(
        await page.evaluate(() => Number(sessionStorage.getItem("__loads"))),
        1,
        "a reload during the ceremony is held",
      );
    }
    if (walk.name === "phone") {
      assert.equal(
        await page
          .getByRole("button", { name: "Use a passkey instead" })
          .count(),
        0,
        "the create door does not offer a device-key road",
      );
      await assertNoPassword(page, "create door");
    }
    assert.deepEqual(errors, [], "no page errors");
    console.log(
      slowWorker
        ? `PASS ${walk.name} (${mode}): worker held ${walk.workerDelay}ms during cancel`
        : `PASS ${walk.name} (${mode}): cancel stays on the passkey`,
    );
  } catch (error) {
    await shot(page, walk, "failure").catch(() => {});
    const boot = await page
      .locator(".boot__status")
      .textContent()
      .catch(() => "");
    const opfs = await page
      .evaluate(() => ({
        mode: globalThis.__opfsMode ?? null,
        native: globalThis.__opfsNativeError ?? null,
      }))
      .catch(() => null);
    console.error(`FAIL ${walk.name}: ${error.message}`);
    console.error(
      `boot: ${boot || "(no status)"} opfs: ${JSON.stringify(opfs)}`,
    );
    if (consoleErrors.length > 0) {
      console.error(`console: ${consoleErrors.slice(-8).join(" | ")}`);
    }
    throw error;
  } finally {
    await context.close();
  }
}

try {
  for (const walk of WALKS) await walkOnce(walk);
  console.log(
    "PASS webkit create: cancelled passkey does not offer a password; desktop-slow-worker delays registration",
  );
} finally {
  await browser.close();
  if (server) await new Promise((resolve) => server.close(resolve));
}
