#!/usr/bin/env node
/**
 * Before and after scan-to-fill, on the tutorial profile builds.
 *
 *   minimal  — selective minimal-local build (Minimal setup hides Scan)
 *   default   — stock build, Default setup
 *   custom    — the same stock build, Custom setup (turns Scan on; Skip all does not apply Default)
 *   full      — selective full build
 *
 * Every profile seals one passkey vault and restores it on WebKit. No PIN,
 * password, or guest path. iPhone 13 and iPad Pro 11 each get a persistent
 * context (ephemeral WebKit has no OPFS).
 *
 * Before is the live route. Default and Full open the editor and must show
 * Scan. Custom does too, after the ceremony turns on Derived item types and
 * Scan to fill — Skip all alone leaves both off. Minimal leaves
 * `vault.derived-records` off, so passport, drivers-license, and card stay
 * on the not-installed page and must not show Scan. After, when Scan is
 * present, is the upload, the preview, and the editor once Apply has filled
 * it. Minimal's after shots are that same page.
 *
 * Writes:
 *   /cursor/stores/bot/sweep/ocr-scan-fill/screenshots/{before,after}/<profile>/{iphone,ipad}/
 *
 * Named files: `<kind>.png` for passport, drivers-license, and card, plus
 * `scan-control.png`, `upload.png`, `preview.png`, and `applied-<kind>.png`
 * where the control exists. Fixtures are the synthetic specimens, not real
 * documents.
 *
 * `VERIFY_SKIP_BUILD=1` or `SCAN_FILL_REUSE_DIST=1` reuses a dist when it
 * already has `index.html`. Stock, full, default, and custom also need
 * `scan-fill/worker.min.js`. minimal-local excludes `vault.scan-fill`, so
 * that walk does not require the worker and is not rebuilt only because
 * the worker is absent. `SCAN_FILL_SHOTS` overrides the output root.
 */
import fs from "node:fs";
import path from "node:path";
import { devices, webkit } from "@playwright/test";
import { stubPrfResults } from "./lib/auth-flow-harness.mjs";
import { persistentLiveBrowser } from "./lib/persistent-live-browser.mjs";
import {
  SCAN_CASES,
  applyScan,
  expectFields,
  installNetworkGuard,
  openVaultWithScan,
  uploadScan,
} from "./lib/scan-fill-walk.mjs";
import { serveLoopbackDist } from "./lib/static-origin-harness.mjs";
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
import {
  appPaths,
  buildDist,
  resolveWalks,
} from "./lib/verification-checklist-profiles.mjs";
import { webkitPasskeyMocks } from "./lib/webkit-passkey-mocks.mjs";

const OUT =
  process.env.SCAN_FILL_SHOTS ??
  "/cursor/stores/bot/sweep/ocr-scan-fill/screenshots";

const PROFILE_DIR = {
  "minimal-local": "minimal",
  default: "default",
  custom: "custom",
  full: "full",
};

const PROJECTS = [
  { name: "iphone", device: devices["iPhone 13"] },
  { name: "ipad", device: devices["iPad Pro 11"] },
];

const { appRoot, scriptsDir, profilesDir } = appPaths();
const base = "/OpenSesame/";
const walks = resolveWalks(profilesDir);

function needsWorker(walk) {
  return walk.name !== "minimal-local";
}

function distFor(walk, cache) {
  const stock = !walk.capabilityProfile;
  const key = stock ? "stock" : walk.name;
  if (cache.has(key)) return cache.get(key);
  const outDir = stock
    ? path.join(appRoot, "dist")
    : path.join(appRoot, "dist-profiles", `scan-fill-${walk.name}`);
  const workerRequired = needsWorker(walk);
  const ready = fs.existsSync(path.join(outDir, "index.html"));
  const worker =
    !workerRequired ||
    fs.existsSync(path.join(outDir, "scan-fill", "worker.min.js"));
  const reuse =
    ready &&
    worker &&
    (process.env.VERIFY_SKIP_BUILD === "1" ||
      process.env.SCAN_FILL_REUSE_DIST === "1");
  if (reuse) {
    console.error(`[scan-fill-shots] reuse ${outDir}`);
  } else {
    // Reuse is only the user flags above. Never set VERIFY_SKIP_BUILD here:
    // a ready minimal-local index is not a reason to skip a normal rebuild.
    // Clear a user skip for this build so it cannot keep a stale dist, then
    // restore the previous value.
    const previous = process.env.VERIFY_SKIP_BUILD;
    delete process.env.VERIFY_SKIP_BUILD;
    try {
      buildDist({
        appRoot,
        scriptsDir,
        outDir,
        capabilityProfile: walk.capabilityProfile ?? null,
      });
    } finally {
      if (previous === undefined) delete process.env.VERIFY_SKIP_BUILD;
      else process.env.VERIFY_SKIP_BUILD = previous;
    }
  }
  if (
    workerRequired &&
    !fs.existsSync(path.join(outDir, "scan-fill", "worker.min.js"))
  ) {
    throw new Error(
      `[scan-fill-shots] ${outDir} is missing scan-fill/worker.min.js`,
    );
  }
  cache.set(key, outDir);
  return outDir;
}

function cleanProfile(profile) {
  for (const phase of ["before", "after"]) {
    fs.rmSync(path.join(OUT, phase, profile), { recursive: true, force: true });
  }
}

/**
 * The editor, or the not-installed page a Minimal plan keeps for a derived
 * type. Default paints "Unknown item type" until the pack registers, so that
 * heading is not terminal unless `allowUnknown` is set.
 */
async function openShotTarget(page, base, scanCase, allowUnknown) {
  await page.evaluate(
    ([root, route]) => {
      history.pushState(null, "", `${root.replace(/\/$/, "")}${route}`);
      dispatchEvent(new PopStateEvent("popstate"));
    },
    [base, scanCase.route],
  );
  const editor = page.locator("form.editor");
  const unknown = page.getByRole("heading", { name: "Unknown item type" });
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (await editor.isVisible().catch(() => false)) return "editor";
    if (allowUnknown && (await unknown.isVisible().catch(() => false))) {
      // The pack queue on Default replaces this page. Minimal never does.
      await page.waitForTimeout(1500);
      if (await editor.isVisible().catch(() => false)) return "editor";
      if (await unknown.isVisible().catch(() => false)) return "unknown";
    }
    await page.waitForTimeout(200);
  }
  return "closed";
}

async function shoot(page, profile, phase, device, name) {
  const dir = path.join(OUT, phase, profile, device);
  fs.mkdirSync(dir, { recursive: true });
  await page.screenshot({
    path: path.join(dir, `${name}.png`),
    fullPage: true,
  });
}

async function dismissOffers(page) {
  const dismiss = page.getByRole("button", { name: /^Dismiss offer:/ });
  for (let guard = 0; guard < 4; guard += 1) {
    const visible = await dismiss
      .first()
      .isVisible()
      .catch(() => false);
    if (!visible) break;
    await dismiss.first().click();
  }
}

/**
 * Custom Skip all does not apply Default. Turn the two capabilities this
 * walk needs on, then skip the rest of the ceremony.
 */
async function chooseCustomWithScan(page) {
  await dismissOffers(page);
  await page.getByRole("button", { name: "Custom", exact: true }).click();
  await page
    .getByRole("tab", { name: "capabilities" })
    .waitFor({ timeout: 20_000 });
  await page
    .getByRole("button", { name: /^Customize this installation/ })
    .click();
  await page.getByTestId("purpose-card-custom").click();
  for (const id of ["vault.derived-records", "vault.scan-fill"]) {
    const card = page
      .getByTestId(`capability-card-${id}`)
      .locator("button.capcard__pick");
    await card.waitFor({ state: "attached", timeout: 15_000 });
    await card.scrollIntoViewIfNeeded();
    if ((await card.getAttribute("aria-pressed")) !== "true") await card.click();
  }
  const save = page.getByRole("button", { name: "Save on this device" });
  await save.scrollIntoViewIfNeeded();
  await save.click();
  const apply = page.getByTestId("capability-apply");
  await apply.waitFor({ state: "attached", timeout: 15_000 });
  await apply.scrollIntoViewIfNeeded();
  await apply.click();
  const outcome = page.getByTestId("capability-outcome");
  await outcome.waitFor({ timeout: 20_000 });
  const label = (await outcome.innerText()).replace(/\s+/g, " ").trim();
  if (!/applied/.test(label)) {
    throw new Error(`[scan-fill-shots] custom apply did not stick: ${label}`);
  }
  const skipAll = page.getByRole("button", { name: "Skip all", exact: true });
  if (await skipAll.isVisible().catch(() => false)) await skipAll.click();
  await page
    .getByRole("heading", { level: 1, name: "Use a passkey" })
    .waitFor({ timeout: 30_000 });
}

/**
 * One passkey vault for this dist and setup label. WebKit restores it.
 * PRF is SHA-256 of the ceremony salt, matching `webkit-passkey-mocks`.
 */
async function sealVault(url, label) {
  const chrome = await launchSealChromium();
  try {
    const context = await chrome.newContext();
    try {
      const page = await context.newPage();
      await stubPrfResults(page);
      await addVaultAuthenticator(context, page);
      await page.goto(url, { waitUntil: "domcontentloaded" });
      await waitForFrontDoor(page);
      await openSetupPicker(page);
      if (label === "Custom") await chooseCustomWithScan(page);
      else await chooseProfile(page, label);
      await sealPasskey(page);
      await lockOpenVault(page);
      return {
        opfs: await readOriginPrivateFiles(page),
        dataKey: await readAtRestDataKey(page),
      };
    } finally {
      await context.close();
    }
  } finally {
    await chrome.close();
  }
}

/**
 * Upload, preview, Apply. Step shots are once per device; each kind keeps
 * its filled editor.
 */
async function fillFromScan(page, scanCase, touch, guard, profile, device, shots) {
  const dialog = await uploadScan(page, scanCase, touch, guard, {
    afterUpload: async () => {
      if (!shots.upload) {
        await shoot(page, profile, "after", device, "upload");
        shots.upload = true;
      }
    },
  });
  await expectFields(dialog, scanCase.preview);
  if (!shots.preview) {
    await shoot(page, profile, "after", device, "preview");
    shots.preview = true;
  }
  await applyScan(page, dialog, touch);
  await expectFields(page, scanCase.applied);
  await shoot(page, profile, "after", device, `applied-${scanCase.kind}`);
  await shoot(page, profile, "after", device, scanCase.kind);
}

const cache = new Map();
// Ephemeral WebKit contexts have no OPFS, so the vault never finishes booting.
const browser = persistentLiveBrowser(webkit);
try {
  for (const walk of walks) {
    const profile = PROFILE_DIR[walk.name] ?? walk.name;
    const minimal = walk.name === "minimal-local";
    cleanProfile(profile);
    const dist = distFor(walk, cache);
    console.log(`[scan-fill-shots] ${profile} ← ${dist}`);
    const served = await serveLoopbackDist({ dist, base, host: "localhost" });
    const { origin, href: url } = served;
    try {
      const sealed = await sealVault(url, walk.setupChoice);
      for (const project of PROJECTS) {
        console.log(`[scan-fill-shots] ${profile} ${project.name}`);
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
          await restoreSealedOrigin(page, sealed.opfs, sealed.dataKey, url);
          await openVaultWithScan(page);
          const shots = { control: false, upload: false, preview: false };
          for (const scanCase of SCAN_CASES) {
            console.log(
              `[scan-fill-shots] ${profile} ${project.name} ${scanCase.kind}`,
            );
            const state = await openShotTarget(page, base, scanCase, minimal);
            if (state === "closed") {
              const body = await page
                .locator("body")
                .innerText()
                .catch(() => "");
              throw new Error(
                `[scan-fill-shots] ${profile}: ${scanCase.kind} did not settle (${body.slice(0, 240)})`,
              );
            }
            await shoot(page, profile, "before", project.name, scanCase.kind);
            const scan = page.getByRole("button", {
              name: "Scan",
              exact: true,
            });
            const visible = await scan.isVisible().catch(() => false);
            if (minimal) {
              if (visible) {
                throw new Error(
                  `[scan-fill-shots] ${profile}: scan control present on minimal for ${scanCase.kind}`,
                );
              }
              // Passport, licence, and card stay on the not-installed page.
              // "editor" would mean Scan is absent for the wrong reason.
              if (state !== "unknown") {
                throw new Error(
                  `[scan-fill-shots] ${profile}: expected the not-installed page for ${scanCase.kind}, got ${state}`,
                );
              }
              await shoot(page, profile, "after", project.name, scanCase.kind);
              continue;
            }
            if (state !== "editor") {
              throw new Error(
                `[scan-fill-shots] ${profile}: editor did not open for ${scanCase.kind}`,
              );
            }
            if (!visible) {
              throw new Error(
                `[scan-fill-shots] ${profile}: scan control missing for ${scanCase.kind}`,
              );
            }
            if (!shots.control) {
              await shoot(page, profile, "before", project.name, "scan-control");
              shots.control = true;
            }
            await fillFromScan(
              page,
              scanCase,
              touch,
              guard,
              profile,
              project.name,
              shots,
            );
          }
        } finally {
          await context.close();
        }
      }
    } finally {
      await served.close();
    }
  }
} finally {
  await browser.close();
}

console.log(`[scan-fill-shots] wrote ${OUT}`);
