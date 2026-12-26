#!/usr/bin/env node
/**
 * Scan to fill on WebKit, the way an iPhone and an iPad upload a photo.
 *
 * Vault creation is passkey-only. Chromium seals one Default vault with a
 * virtual authenticator; each WebKit device restores that origin and scans.
 * WebKit cannot host the authenticator, so the seal stubs PRF to SHA-256 of
 * the ceremony salt — the same output `webkit-passkey-mocks` returns — and
 * the restored vault unlocks with that passkey. No PIN path.
 *
 * Each item type opens on `/vault/new/<kind>`. Scan takes a synthetic
 * fixture, the preview shows the mapped fields, and Apply writes the inputs.
 * A request to any host other than this origin during that read fails the run.
 *
 *   VITE_BASE=/OpenSesame/ npm run build -w @opensesame/pages
 *   npm run verify:scan-fill -w @opensesame/pages
 *
 * The script builds Pages first unless `VERIFY_SKIP_BUILD=1`.
 * `PAGES_VERIFY_DIST` selects another built distribution.
 * Passkey seal needs `PLAYWRIGHT_CHROMIUM` or a bundled Chromium, and a
 * `localhost` origin (browsers reject WebAuthn on a raw IP).
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { devices, webkit } from "@playwright/test";
import { stubPrfResults } from "./lib/auth-flow-harness.mjs";
import { persistentLiveBrowser } from "./lib/persistent-live-browser.mjs";
import {
  SCAN_CASES,
  installNetworkGuard,
  openEditor,
  openVaultWithScan,
  scanAndCheck,
} from "./lib/scan-fill-walk.mjs";
import { serveLoopbackDist } from "./lib/static-origin-harness.mjs";
import { SCAN_FILL_ASSETS } from "./scan-fill-tesseract-assets.mjs";
import {
  addVaultAuthenticator,
  chooseProfile,
  launchSealChromium,
  lockOpenVault,
  openSetupPicker,
  readAtRestDataKey,
  readOriginPrivateFiles,
  restoreSealedOrigin,
  sealPasskey,
  waitForFrontDoor,
} from "./lib/unlock-idle-guide-browser.mjs";
import { webkitPasskeyMocks } from "./lib/webkit-passkey-mocks.mjs";

const appRoot = path.resolve(import.meta.dirname, "..");
const repoRoot = path.resolve(appRoot, "../..");
const dist = path.resolve(appRoot, process.env.PAGES_VERIFY_DIST ?? "dist");
const base = process.env.VITE_BASE ?? "/OpenSesame/";

const PROJECTS = [
  { name: "iphone", device: devices["iPhone 13"] },
  { name: "ipad", device: devices["iPad Pro 11"] },
];

function buildPages() {
  if (process.env.VERIFY_SKIP_BUILD === "1") return;
  execFileSync("npm", ["run", "build", "-w", "@opensesame/pages"], {
    cwd: repoRoot,
    stdio: "inherit",
    env: { ...process.env, VITE_BASE: base },
  });
}

buildPages();
if (!fs.existsSync(path.join(dist, "index.html"))) {
  console.error(`no build at ${dist} — run the pages build first`);
  process.exit(2);
}
// A dist with only index.html hangs the walk for the full timeout. The
// worker, wasm, and traineddata must be on disk even when the build was skipped.
for (const file of Object.values(SCAN_FILL_ASSETS)) {
  const asset = path.join(dist, file);
  if (!fs.existsSync(asset)) {
    console.error(`no scan-fill asset at ${asset}`);
    process.exit(2);
  }
}
for (const scanCase of SCAN_CASES) {
  const file = path.join(appRoot, "test/scan-fill/fixtures", scanCase.fixture);
  if (!fs.existsSync(file)) {
    console.error(`missing fixture ${file}`);
    process.exit(2);
  }
}

let served;
let chrome;
let opfs;
let dataKey;
try {
  served = await serveLoopbackDist({ dist, base, host: "localhost" });
  const { origin, href: url } = served;
  chrome = await launchSealChromium();
  const made = await chrome.newContext();
  try {
    const madePage = await made.newPage();
    // Same salt hash the WebKit mock answers with, so restore can unlock.
    await stubPrfResults(madePage);
    await addVaultAuthenticator(made, madePage);
    await madePage.goto(url, { waitUntil: "domcontentloaded" });
    await waitForFrontDoor(madePage);
    await openSetupPicker(madePage);
    await chooseProfile(madePage, "Default");
    await sealPasskey(madePage);
    await lockOpenVault(madePage);
    opfs = await readOriginPrivateFiles(madePage);
    dataKey = await readAtRestDataKey(madePage);
  } finally {
    await made.close();
  }

  // Ephemeral WebKit contexts have no OPFS, so the vault never finishes booting.
  const browser = persistentLiveBrowser(webkit);
  try {
    for (const project of PROJECTS) {
      console.log(`[scan-fill] ${project.name}`);
      // Device presets carry defaultBrowserType for project routing.
      // webkit.newContext rejects that key.
      const device = { ...project.device };
      delete device.defaultBrowserType;
      const context = await browser.newContext(device);
      try {
        await context.addInitScript(webkitPasskeyMocks);
        const page = await context.newPage();
        const guard = installNetworkGuard(page, origin);
        await guard.arm();
        const touch = Boolean(project.device.hasTouch);
        await restoreSealedOrigin(page, opfs, dataKey, url);
        await openVaultWithScan(page);
        for (const scanCase of SCAN_CASES) {
          console.log(`[scan-fill] ${project.name} ${scanCase.kind}`);
          const ready = await openEditor(page, base, scanCase);
          if (!ready) {
            throw new Error(`${scanCase.kind}: editor did not open`);
          }
          await scanAndCheck(page, scanCase, touch, guard);
        }
      } finally {
        // A failed scanAndCheck must not leak a persistent browser context.
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
} finally {
  await chrome?.close().catch(() => {});
  await served?.close();
}

console.log("[scan-fill] ok");
