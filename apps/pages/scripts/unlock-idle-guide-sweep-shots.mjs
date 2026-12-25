#!/usr/bin/env node
/**
 * Sweep shots for the idle unlock guide. WebKit, one profile per run.
 *
 *   cd apps/pages
 *   EVIDENCE_DIST=dist SWEEP_PROFILE=default \
 *     node scripts/unlock-idle-guide-sweep-shots.mjs
 *
 * Optional: SWEEP_DEVICE=iphone|ipad (default both), SWEEP_OUT, SWEEP_PHASE.
 * PNGs land in /opt/cursor/artifacts/unlock-idle-guide/<profile>/.
 * Progress is appended to
 * /cursor/stores/bot/sweep/unlock-idle-guide/02-progress.md.
 */
import fs from "node:fs";
import path from "node:path";
import { serveLoopbackDist } from "./lib/static-origin-harness.mjs";
import {
  SETUP_LABEL,
  addVaultAuthenticator,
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

const PROFILE = process.env.SWEEP_PROFILE ?? "default";
const label = SETUP_LABEL[PROFILE];
const deviceFilter = process.env.SWEEP_DEVICE ?? "both";
const outDir =
  process.env.SWEEP_OUT ??
  path.join("/opt/cursor/artifacts/unlock-idle-guide", PROFILE);
const dist =
  process.env.EVIDENCE_DIST ?? path.resolve(import.meta.dirname, "../dist");
const base = process.env.VITE_BASE ?? "/OpenSesame/";
const progressFile =
  process.env.SWEEP_PROGRESS ??
  "/cursor/stores/bot/sweep/unlock-idle-guide/02-progress.md";

if (!label || !["iphone", "ipad", "both"].includes(deviceFilter)) {
  console.error(
    "SWEEP_PROFILE=minimal|default|custom|full and SWEEP_DEVICE=iphone|ipad|both",
  );
  process.exit(2);
}
if (!fs.existsSync(path.join(dist, "index.html"))) {
  console.error(`missing build at ${dist}`);
  process.exit(2);
}

fs.mkdirSync(outDir, { recursive: true });
const devicesToRun =
  deviceFilter === "both" ? ["iphone", "ipad"] : [deviceFilter];

function note(line) {
  const stamp = new Date().toISOString();
  const text = `- ${stamp} ${line}\n`;
  try {
    fs.mkdirSync(path.dirname(progressFile), { recursive: true });
    if (!fs.existsSync(progressFile)) {
      fs.writeFileSync(progressFile, "# Unlock idle guide sweep\n\n");
    }
    fs.appendFileSync(progressFile, text);
  } catch (error) {
    console.error(`progress not written (${error.message})`);
  }
  console.log(line);
}

async function shot(page, name) {
  const file = path.join(outDir, name);
  await page.screenshot({ path: file, fullPage: true, animations: "disabled" });
  return file;
}

const served = await serveLoopbackDist({ dist, base, host: "localhost" });
const url = served.href;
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
  note(`start ${PROFILE} devices=${devicesToRun.join(",")} out=${outDir}`);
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
    await chooseProfile(madePage, label);
    await sealPasskey(madePage);
    await lockOpenVault(madePage);
    opfs = await readOriginPrivateFiles(madePage);
    dataKey = await readAtRestDataKey(madePage);
  } finally {
    await closeTracked(made);
  }
  note(
    `${PROFILE}: sealed a passkey vault for the idle shots (${opfs.length} files)`,
  );

  for (const device of devicesToRun) {
    const fresh = track(await openWebKitDevice(device));
    try {
      await installGuideHooks(fresh, 400);
      const page = await fresh.newPage();
      page.on("pageerror", (error) => {
        console.error(`${device} pageerror: ${error.message}`);
      });
      await page.goto(url, { waitUntil: "domcontentloaded" });
      await waitForFrontDoor(page);
      await shot(page, `${device}-front-door.png`);
      await openSetupPicker(page);
      await shot(page, `${device}-setup-picker.png`);
      await chooseProfile(page, label);
      await shot(page, `${device}-passkey-seal.png`);
    } finally {
      await closeTracked(fresh);
    }

    const idle = track(await openWebKitDevice(device));
    try {
      await installGuideHooks(idle, 400);
      const idlePage = await idle.newPage();
      await restoreSealedOrigin(idlePage, opfs, dataKey, url);
      await waitForIdleUnlockCoach(idlePage);
      await shot(idlePage, `${device}-idle-unlock.png`);
    } finally {
      await closeTracked(idle);
    }
    note(`${PROFILE}/${device}: idle unlock coach captured`);
  }
  note(`OK ${PROFILE} → ${outDir}`);
} catch (error) {
  note(`FAIL ${PROFILE}: ${error.message}`);
  process.exitCode = 1;
} finally {
  for (const context of [...openContexts]) {
    await closeTracked(context);
  }
  await chrome.close().catch(() => {});
  await served.close();
}
