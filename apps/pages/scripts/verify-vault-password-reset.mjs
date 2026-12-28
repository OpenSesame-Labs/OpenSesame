#!/usr/bin/env node
/**
 * Vault password-reset handoff against the built static PWA.
 *
 * Path 1 (not configured): a locally sealed vault with no `ai.password-reset`
 * approval. The rotation action prompts through the bell tray with a Settings
 * action, while the editor generates a new password locally.
 *
 * Path 2 (configured): following the notice's Settings action and turning
 * Password reset on routes the same key through the installed readiness
 * seam. A locally sealed vault has no browser approval to dispatch changes.
 * Confirm the same fallback in Settings and the tray without asking anyone
 * to download a model or connect a provider. Approved browser setup and
 * queueing are covered by ResetSetupCheck and RotationPanel tests.
 *
 * No loopback API is called: the static origin harness serves dist/ and
 * every assertion is on DOM the person would see.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { routedBudgets } from "./lib/network-budgets.mjs";
import {
  accountTypeOn,
  activateCapabilitySwitch,
  sealLocalOnly,
} from "./lib/pages-journey.mjs";
import { privateTempDir } from "./lib/private-files.mjs";
import { createHarness } from "./lib/static-origin-harness.mjs";

const origin = "https://opensesame-labs.github.io";
const base = process.env.VITE_BASE ?? "/OpenSesame/";
const out =
  process.env.PAGES_VERIFY_OUT ??
  privateTempDir("opensesame-vault-password-reset-");
fs.mkdirSync(out, { recursive: true });
console.log(`Evidence: ${out}`);
const harness = createHarness({
  dist:
    process.env.EVIDENCE_DIST ?? path.resolve(import.meta.dirname, "../dist"),
  origin,
  base,
  out,
});
const browser = await harness.launch({
  args: process.env.PLAYWRIGHT_NO_SANDBOX
    ? ["--no-sandbox", "--disable-dev-shm-usage"]
    : [],
});

async function openTray(page) {
  const bell = page
    .getByRole("button", { name: /^Notifications/ })
    .locator("visible=true")
    .first();
  await bell.waitFor({ timeout: 15000 });
  await bell.click();
  const tray = page.getByRole("dialog", { name: "Notifications" });
  await tray.waitFor({ timeout: 15000 });
  return tray;
}

async function closeTray(page) {
  await page.keyboard.press("Escape");
  await page
    .getByRole("dialog", { name: "Notifications" })
    .waitFor({ state: "detached", timeout: 15000 });
}

try {
  const { page, context } = await harness.newPage(browser, {
    device: { viewport: { width: 1280, height: 900 } },
  });
  const budgets = routedBudgets("reset", origin, base);
  await budgets.watch("passwordReset", context);
  await page.goto(`${origin}${base}`);
  await sealLocalOnly(page);

  // An account with an https site and a generated password.
  await accountTypeOn(page);
  await page.evaluate(
    (route) => {
      history.pushState(null, "", route);
      window.dispatchEvent(new PopStateEvent("popstate"));
    },
    `${base}vault/new/account?uri=${encodeURIComponent("https://mail.example.test")}`,
  );
  await page
    .getByLabel("Name", { exact: true })
    .first()
    .fill("Reset Walk Account");
  await page.getByRole("button", { name: "Save item" }).first().click();
  await page.waitForURL((url) => /\/vault\/[^/]+$/.test(url.pathname));
  const itemUrl = page.url();
  assert.equal(
    await page
      .locator(".setup-tip a")
      .filter({ hasText: /remote browser/ })
      .count(),
    0,
    "saving a new login is distinct from changing an existing password",
  );

  // The rotation panel prompts for setup.
  const rotation = page.getByRole("region", { name: "Rotation" });
  await rotation.waitFor({ timeout: 15000 });
  await rotation
    .getByRole("button", { name: /Request password rotation/ })
    .click();
  const tray = await openTray(page);
  const prompt = tray.getByRole("article").filter({
    has: page.getByText("Password reset", { exact: true }),
  });
  await prompt.getByText(/Turn on Password reset/).waitFor();
  assert.equal(
    await prompt.getByRole("button", { name: "Settings", exact: true }).count(),
    1,
    "the not-configured notice carries a Settings action",
  );
  await prompt.getByRole("button", { name: "Settings", exact: true }).click();
  await page.waitForURL((url) =>
    url.pathname.endsWith("/settings/features/password-reset"),
  );
  await tray.waitFor({ state: "detached" });
  const toggle = page.getByRole("switch", {
    name: "Password reset",
    exact: true,
  });
  await toggle.waitFor();

  // Turn on Password reset directly from the page the notice opened.
  await activateCapabilitySwitch(page, toggle);
  const setup = page.locator(".reset-setup");
  await setup.getByText("Remote browser and AI setup").click();
  const blocked = /permission to start automatic password changes/;
  await setup.getByText(blocked).waitFor();
  assert.equal(await setup.getByRole("link").count(), 0);
  const item = new URL(itemUrl);
  await page.evaluate((route) => {
    history.pushState(null, "", route);
    window.dispatchEvent(new PopStateEvent("popstate"));
  }, `${item.pathname}${item.search}${item.hash}`);
  await rotation.getByText(blocked).waitFor({ timeout: 15000 });
  await rotation
    .getByRole("button", { name: /Request password rotation/ })
    .click();
  await openTray(page);
  await prompt.getByText(blocked).waitFor();
  assert.equal(await prompt.count(), 1, "one notice, updated in place");
  assert.equal(
    await prompt.getByRole("button", { name: "Settings", exact: true }).count(),
    0,
    "an unapproved browser is never sent back through setup",
  );
  await closeTray(page);

  // A local password remains available without permission to change the website.
  await page.getByRole("link", { name: "Edit", exact: true }).click();
  const password = page.getByLabel("Password", { exact: true });
  await password.waitFor({ timeout: 15000 });
  await page.getByRole("button", { name: "Show password" }).click();
  const before = await password.inputValue();
  await page.getByRole("button", { name: "Generate another password" }).click();
  const generated = await password.inputValue();
  assert(
    generated.length > 0 && generated !== before,
    "the editor generates a new local password",
  );

  assert.deepEqual(harness.failures, []);
  await context.close();
  budgets.finish();
  console.log(
    "Vault password-reset setup, browser approval fallback, and local generation passed.",
  );
} finally {
  await browser.close();
}
