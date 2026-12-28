// Playwright journeys for product-experience paths the built Pages app
// can drive without Host/Identity. Starts with J-CONFIG (prefs save
// surviving lock/unlock/reload).
//
//   VITE_BASE=/OpenSesame/ npm run build -w @opensesame/pages
//   PLAYWRIGHT_CHROMIUM=... node apps/pages/scripts/verify-experience-journeys.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { walkJAppRecipe } from "./lib/j-app-recipe-journey.mjs";
import { walkJConfig } from "./lib/j-config-journey.mjs";
import { walkJConflict } from "./lib/j-conflict-journey.mjs";
import { walkJCredentials } from "./lib/j-credentials-journey.mjs";
import { walkJDuressGuest } from "./lib/j-duress-guest-journey.mjs";
import { walkJDuress } from "./lib/j-duress-journey.mjs";
import { walkJDuressFreeze } from "./lib/j-duress-mode-freeze-journey.mjs";
import { walkJDuressItems } from "./lib/j-duress-mode-items-journey.mjs";
import { walkJDuressVisible } from "./lib/j-duress-mode-visible-journey.mjs";
import { walkJDuressModeWipe } from "./lib/j-duress-mode-wipe-journey.mjs";
import { walkJExplain } from "./lib/j-explain-journey.mjs";
import { walkJFile } from "./lib/j-file-journey.mjs";
import { walkJNav } from "./lib/j-nav-journey.mjs";
import { walkJSupport } from "./lib/j-support-journey.mjs";
import { walkJTravelItems } from "./lib/j-travel-items-journey.mjs";
import { walkJTravel } from "./lib/j-travel-journey.mjs";
import { walkJTypes } from "./lib/j-types-journey.mjs";
import {
  addCapabilities,
  openSection,
  openSettingsCategory,
  sealLocalOnly,
} from "./lib/pages-journey.mjs";
import { inTurn, parseShard } from "./lib/shard.mjs";
import { createHarness } from "./lib/static-origin-harness.mjs";

/**
 * J-APPROVAL (local plane): inbox triage filter is wired through
 * filterInboxRows. Hosted Identity inbox remains absent without a remote
 * session — do not launder verify:local-iam as this walk.
 */

async function walkJApproval({ page, origin, base, check, snap }) {
  await page.goto(`${origin}${base}`, { waitUntil: "networkidle" });
  await sealLocalOnly(page);
  // Access belongs to a capability: choose it before its rail row exists.
  await addCapabilities(page, ["Access authority"]);
  await openSection(page, "access/");
  await page.getByRole("treeitem", { name: "Requests", exact: true }).click();
  const panel = page.locator('.record-workspace[data-section="Access"]');
  await panel.waitFor({ timeout: 15000 });
  const filter = panel.getByLabel("Local request status filter");
  await filter.waitFor({ timeout: 8000 });
  check((await filter.inputValue()) === "all", "filter defaults to all");
  await filter.selectOption("pending");
  check((await filter.inputValue()) === "pending", "pending filter selectable");
  await filter.selectOption("expired");
  check((await filter.inputValue()) === "expired", "expired filter selectable");
  await filter.selectOption("all");
  check(
    (await page.getByLabel("Approval status filter").count()) === 0,
    "hosted inbox filter is withheld without Identity",
  );
  await snap(page, "J-APPROVAL-local-filter");
}

/**
 * J-RECOVERY: Settings › Security states that identity recovery does not
 * unwrap the vault key. The sentence sits with the keys it governs (Unlock
 * methods), so a fresh vault — which has no recovery codes and therefore no
 * Recovery panel (ADR 0158) — still says it.
 */

async function walkJRecovery({ page, origin, base, check, snap }) {
  await page.goto(`${origin}${base}`, { waitUntil: "networkidle" });
  await sealLocalOnly(page);
  await openSettingsCategory(page, "Security");
  await page.getByRole("heading", { name: "Unlock methods" }).waitFor({
    timeout: 15000,
  });
  const hint = await page
    .getByRole("heading", { name: "Unlock methods" })
    .locator("..")
    .innerText();
  check(
    /signing in to an account does not/i.test(hint),
    "identity recovery copy refuses vault unwrap",
  );
  await snap(page, "J-RECOVERY-security");
}

const here = path.dirname(fileURLToPath(import.meta.url));
const DIST = process.env.PAGES_VERIFY_DIST ?? path.resolve(here, "..", "dist");
const ORIGIN = process.env.PAGES_ORIGIN ?? "https://opensesame-labs.github.io";
const BASE = process.env.VITE_BASE ?? "/OpenSesame/";
const OUT = path.resolve(
  process.env.PAGES_VERIFY_OUT ??
    path.join(here, "..", "..", "..", "artifacts", "experience-journeys"),
);

if (!fs.existsSync(path.join(DIST, "index.html"))) {
  console.error(`no build at ${DIST} — run the pages build first`);
  process.exit(2);
}
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

const { log, failures, check, setStep, launch, newPage, snap } = createHarness({
  dist: DIST,
  origin: ORIGIN,
  base: BASE,
  out: OUT,
});

// EXPERIENCE_ONLY=J-TRAVEL-ITEMS,J-TRAVEL runs just those walks (a rebuilt
// app with a step switched off is proved against the one walk it must fail).
const ONLY = (process.env.EXPERIENCE_ONLY ?? "")
  .split(",")
  .map((name) => name.trim())
  .filter(Boolean);

// EXPERIENCE_SHARD=k/n runs every nth walk, in the order below, from the kth:
// each walk runs in exactly one shard, and a walk added later joins the next.
const SHARD = parseShard(process.env.EXPERIENCE_SHARD, "EXPERIENCE_SHARD");
let walkIndex = 0;

async function runWalk(name, walk) {
  if (ONLY.length > 0 && !ONLY.includes(name)) return;
  const mine = inTurn(walkIndex, SHARD);
  walkIndex += 1;
  if (!mine) return;
  const { page, context } = await newPage(browser);
  setStep(name);
  try {
    await walk({ page, context, origin: ORIGIN, base: BASE, check, snap });
    console.log(`PASS ${name}`);
  } catch (error) {
    const body = await page
      .evaluate(() => document.body.innerText)
      .catch(() => "");
    console.error(
      `${name} threw:`,
      error instanceof Error ? error.message : error,
    );
    console.error(body.slice(0, 2000));
    failures.push(
      `[${name}] ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  await context.close();
}

const browser = await launch();
try {
  await runWalk("J-CONFIG", walkJConfig);
  await runWalk("J-FILE", walkJFile);
  await runWalk("J-CONFLICT", walkJConflict);
  await runWalk("J-NAV", walkJNav);
  await runWalk("J-APP-RECIPE", walkJAppRecipe);
  await runWalk("J-TYPES", walkJTypes);
  await runWalk("J-CREDENTIALS", walkJCredentials);
  // J-HOST-CONFIG retired with its surface: Project configs was Host setup,
  // and ADR 0128 took Host out of Pages entirely rather than leave a panel
  // that dead-ends with nothing behind it.
  await runWalk("J-EXPLAIN", walkJExplain);
  await runWalk("J-APPROVAL", walkJApproval);
  await runWalk("J-RECOVERY", walkJRecovery);
  await runWalk("J-SUPPORT", walkJSupport);
  await runWalk("J-DURESS", walkJDuress);
  await runWalk("J-DURESS-GUEST", walkJDuressGuest);
  await runWalk("J-DURESS-ITEMS", walkJDuressItems);
  await runWalk("J-DURESS-VISIBLE", walkJDuressVisible);
  await runWalk("J-DURESS-MODE-WIPE", walkJDuressModeWipe);
  await runWalk("J-DURESS-FREEZE", walkJDuressFreeze);
  await runWalk("J-TRAVEL", walkJTravel);
  await runWalk("J-TRAVEL-ITEMS", walkJTravelItems);
} finally {
  await browser.close();
}

fs.writeFileSync(path.join(OUT, "log.json"), JSON.stringify(log, null, 2));
const hard = log.filter(
  (entry) =>
    entry.kind === "FAIL" ||
    entry.kind === "PAGE-ERROR" ||
    entry.kind === "LOOPBACK-REQUEST",
);
if (failures.length || hard.length) {
  for (const item of failures) console.error(`FAIL ${item}`);
  for (const entry of hard) {
    console.error(`FAIL [${entry.step}] ${entry.kind}: ${entry.detail}`);
  }
  process.exit(1);
}
console.log(`PASS experience journeys — artifacts in ${OUT}`);
