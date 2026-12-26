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

try {
  const blocked = await openWebKitDevice("iphone");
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
  await blocked.close();

  const made = await chrome.newContext();
  await installGuideHooks(made, 400);
  const madePage = await made.newPage();
  await addVaultAuthenticator(made, madePage);
  await madePage.goto(url, { waitUntil: "domcontentloaded" });
  await waitForFrontDoor(madePage);
  await openSetupPicker(madePage);
  await chooseProfile(madePage, "Default");
  await sealPasskey(madePage);
  await lockOpenVault(madePage);
  const opfs = await readOriginPrivateFiles(madePage);
  const dataKey = await readAtRestDataKey(madePage);
  console.log(`sealed vault files: ${opfs.length}`);
  await made.close();

  const idle = await openWebKitDevice("iphone");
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
  await idle.close();
} finally {
  await chrome.close().catch(() => {});
  await served?.close();
}
