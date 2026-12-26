#!/usr/bin/env node
/**
 * BEFORE evidence from live GitHub Pages (main production), WebKit iPhone/iPad.
 *   PRODUCTION_BASE=https://opensesame-labs.github.io/OpenSesame/
 *   PRODUCTION_SHA=f5a6005410fc687c3655304655f88ac687e1ba82
 *   PASSKEY_INSTALL_SHOTS=/cursor/stores/bot/sweep/passkey-seal/screenshots
 */

import fs from "node:fs";
import path from "node:path";
import { devices, webkit } from "@playwright/test";
import { memoryOpfs } from "./lib/memory-opfs-init.mjs";
import {
  applySetupChoice,
  captureChoices,
  dismissGateOffers,
} from "./lib/verification-checklist-setup.mjs";
import { mark } from "./lib/verification-checklist-shot.mjs";

const STORE =
  process.env.PASSKEY_INSTALL_SHOTS ??
  "/cursor/stores/bot/sweep/passkey-seal/screenshots";
const BASE = process.env.PRODUCTION_BASE ?? "https://opensesame-labs.github.io/OpenSesame/";
const SHA = process.env.PRODUCTION_SHA ?? "f5a6005410fc687c3655304655f88ac687e1ba82";
const LOG_PATH =
  process.env.PRODUCTION_SHOT_LOG ??
  "/cursor/stores/bot/sweep/passkey-seal/logs/3121-screenshots-before-production.log";

const PROFILES = [
  { name: "minimal-local", choice: "Minimal" },
  { name: "default", choice: "Default" },
  { name: "custom", choice: "Custom" },
  { name: "full", choice: "Full" },
];

const DEVICE_CONTEXTS = [
  { tag: "iphone", context: devices["iPhone 13"] },
  { tag: "ipad", context: devices["iPad (gen 7)"] },
];

function log(line) {
  const msg = `[${new Date().toISOString()}] ${line}\n`;
  fs.mkdirSync(path.dirname(LOG_PATH), { recursive: true });
  fs.appendFileSync(LOG_PATH, msg);
  console.log(line);
}

/** Fail the walk when any `mark()` check is not ok. */
function assertRecord(record) {
  const failed = record.checks.filter((check) => !check.ok);
  if (failed.length === 0) return;
  const lines = failed.map(
    (check) => `${check.id}: ${check.detail || "not ok"}`,
  );
  for (const line of lines) log(`FAIL ${line}`);
  throw new Error(`mark() checks failed:\n${lines.join("\n")}`);
}

async function dismissStaleNotices(page) {
  const dismiss = page.getByRole("button", { name: "Dismiss", exact: true });
  for (let guard = 0; guard < 3; guard += 1) {
    const visible = await dismiss.first().isVisible().catch(() => false);
    if (!visible) break;
    await dismiss.first().click();
    await page.waitForTimeout(300);
  }
}

async function shot(page, dir, name) {
  fs.mkdirSync(dir, { recursive: true });
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(dir, `${name}.png`) });
}

/** Production main: door button or create heading (same as install walk). */
async function openCreateDoor(page, shotFn, record, href) {
  await page.goto(href, { waitUntil: "load", timeout: 120_000 });
  await page
    .getByRole("button", { name: "Create my vault", exact: true })
    .or(page.getByRole("heading", { level: 1, name: "Create your vault" }))
    .first()
    .waitFor({ state: "visible", timeout: 120_000 });
  await dismissStaleNotices(page);
  await dismissGateOffers(page);
  const door = page.getByRole("button", { name: "Create my vault", exact: true });
  const createPage = page.getByRole("heading", {
    level: 1,
    name: "Create your vault",
  });
  await door.or(createPage).first().waitFor({ state: "visible", timeout: 120_000 });
  await shotFn("front-door");
  const skip = await page
    .getByRole("button", { name: "Try it without saving" })
    .count();
  const guestButton = await page
    .getByRole("button", { name: "Continue as guest", exact: true })
    .count();
  mark(record, "U3-door-skip", skip === 1, `skip buttons: ${skip}`);
  mark(
    record,
    "U3-no-continue-as-guest-on-door",
    guestButton === 0,
    `Continue as guest: ${guestButton}`,
  );
}

async function walkProfile(browser, profile, device) {
  const outDir = path.join(STORE, "before", profile.name, device.tag);
  const href = new URL(BASE, "https://opensesame-labs.github.io").toString();
  const context = await browser.newContext({
    ...device.context,
    serviceWorkers: "block",
  });
  await context.addInitScript(memoryOpfs);
  const page = await context.newPage();
  const record = { checks: [] };
  try {
    await openCreateDoor(page, (step) => shot(page, outDir, step), record, href);
    await captureChoices(page, (step) => shot(page, outDir, step), record);
    await applySetupChoice(page, (step) => shot(page, outDir, step), record, profile.choice);
    await dismissStaleNotices(page);
    await shot(page, outDir, "create-door-before-policy");
    const pwd = await page.getByLabel("Password", { exact: true }).count();
    const pin = await page.getByLabel(/PIN/i).count();
    const passkey = await page
      .getByRole("button", { name: /passkey/i })
      .count();
    log(
      `before/${profile.name}/${device.tag} url=${href} sha=${SHA} passwordFields=${pwd} pinFields=${pin} passkeyButtons=${passkey}`,
    );
    assertRecord(record);
  } finally {
    await context.close();
  }
}

log(`BEGIN production BEFORE base=${BASE} main_sha=${SHA}`);
const browser = await webkit.launch();
try {
  for (const profile of PROFILES) {
    for (const device of DEVICE_CONTEXTS) {
      await walkProfile(browser, profile, device);
    }
  }
} finally {
  await browser.close();
}
log("DONE production BEFORE");