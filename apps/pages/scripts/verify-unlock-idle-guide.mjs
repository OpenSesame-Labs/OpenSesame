#!/usr/bin/env node
/**
 * WebKit: idle unlock coach after a short delay, and Next blocked on an
 * action step of the passkey seal tutorial.
 *
 *   VITE_BASE=/OpenSesame/ npm run build -w @opensesame/pages
 *   npm run verify:unlock-idle-guide -w @opensesame/pages
 *
 * UNLOCK_IDLE_GUIDE_URL walks a server that is already up (vite or dist).
 */
import fs from "node:fs";
import path from "node:path";
import { serveLoopbackDist } from "./lib/static-origin-harness.mjs";
import {
  addVaultAuthenticator,
  assertSealNextBlocked,
  chooseProfile,
  installGuideHooks,
  launchSealChromium,
  lockOpenVault,
  openSetupPicker,
  openWebKitDevice,
  readAtRestDataKey,
  readOriginPrivateFiles,
  restoreSealedOrigin,
  sealPasskey,
  waitForFrontDoor,
  waitForIdleUnlockCoach,
} from "./lib/unlock-idle-guide-browser.mjs";

const dist = path.resolve(
  import.meta.dirname,
  "..",
  process.env.PAGES_VERIFY_DIST ?? "dist",
);
const base = process.env.VITE_BASE ?? "/OpenSesame/";
const external = process.env.UNLOCK_IDLE_GUIDE_URL;
if (!external && !fs.existsSync(path.join(dist, "index.html"))) {
  console.error(`no build at ${dist} — run the pages build first`);
  process.exit(2);
}

const served = external
  ? null
  : await serveLoopbackDist({ dist, base, host: "localhost" });
const url = external ?? served.href;

const chrome = await launchSealChromium();
const openContexts = new Set();

function track(context) {
  openContexts.add(context);
  return context;
}

async function closeTracked(context) {
  if (!openContexts.has(context)) return;
  try {
    await context.close();
  } catch {
    return;
  }
  openContexts.delete(context);
}

try {
  const blocked = track(await openWebKitDevice("iphone"));
  try {
    await installGuideHooks(blocked, 400);
    const blockedPage = await blocked.newPage();
    blockedPage.on("pageerror", (error) => {
      console.error(`pageerror: ${error.message}`);
    });
    await blockedPage.goto(url, { waitUntil: "domcontentloaded" });
    await waitForFrontDoor(blockedPage);
    await openSetupPicker(blockedPage);
    await chooseProfile(blockedPage, "Default");
    await assertSealNextBlocked(blockedPage);
    console.log("PASS webkit: Next stays on the passkey seal action step");
  } finally {
    await closeTracked(blocked);
  }

  const made = track(await chrome.newContext());
  let opfs;
  let dataKey;
  try {
    await installGuideHooks(made, 400);
    const madePage = await made.newPage();
    await addVaultAuthenticator(made, madePage);
    await madePage.goto(url, { waitUntil: "domcontentloaded" });
    await waitForFrontDoor(madePage);
    await openSetupPicker(madePage);
    await chooseProfile(madePage, "Default");
    await sealPasskey(madePage);
    await lockOpenVault(madePage);
    opfs = await readOriginPrivateFiles(madePage);
    dataKey = await readAtRestDataKey(madePage);
    console.log(`sealed vault files: ${opfs.length}`);
  } finally {
    await closeTracked(made);
  }

  const idle = track(await openWebKitDevice("iphone"));
  try {
    await installGuideHooks(idle, 400);
    const idlePage = await idle.newPage();
    idlePage.on("pageerror", (error) => {
      console.error(`idle pageerror: ${error.message}`);
    });
    await restoreSealedOrigin(idlePage, opfs, dataKey, url);
    try {
      await waitForIdleUnlockCoach(idlePage);
    } catch (error) {
      const text = await idlePage
        .locator("body")
        .innerText()
        .catch(() => "");
      console.error(text.slice(0, 600));
      throw error;
    }
    console.log("PASS webkit: idle unlock guide appears");
  } finally {
    await closeTracked(idle);
  }
} finally {
  for (const context of [...openContexts]) {
    await closeTracked(context);
  }
  await chrome.close().catch(() => {});
  await served?.close();
}
