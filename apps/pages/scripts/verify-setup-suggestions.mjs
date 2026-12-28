/** First use from an earned suggestion. Each walk starts in a fresh personal
 * vault and operates the real switches. All test data stays in the browser.
 * The command walks provide the optional platform API, and the breach walk
 * intercepts both public lists. No live accounts or services are needed. */
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { expect } from "@playwright/test";
import {
  activateCapabilitySwitch,
  chooseMinimal,
  sealLocalOnly,
} from "./lib/pages-journey.mjs";
import { privateTempDir } from "./lib/private-files.mjs";
import { alerts, contacts } from "./lib/setup-suggestion-identity.mjs";
import { createHarness } from "./lib/static-origin-harness.mjs";

const base = process.env.VITE_BASE ?? "/OpenSesame/";
const loopback = process.argv.includes("--loopback");
const origin = loopback
  ? "http://localhost:41901"
  : "https://opensesame-labs.github.io";
const harness = createHarness({
  origin,
  base,
  dist:
    process.env.PAGES_VERIFY_DIST ??
    fileURLToPath(
      new URL(
        loopback ? "../dist-secret-backends-verify" : "../dist",
        import.meta.url,
      ),
    ),
  out: privateTempDir("setup-suggestions-"),
});

const button = (page, name) =>
  page
    .getByRole("button", { name, exact: true })
    .filter({ visible: true })
    .first();
const link = (page, name) =>
  page.getByRole("link", { name }).filter({ visible: true }).first();

// Walk into a task without reloading the vault. Every setup step after it
// begins with the control a person would use.
async function visit(page, path) {
  await page.evaluate((route) => {
    history.pushState(null, "", route);
    window.dispatchEvent(new PopStateEvent("popstate"));
  }, base + path);
}

async function follow(page, goal) {
  const tip = page.locator(".setup-tip a:visible");
  await expect(tip).toHaveCount(1, { timeout: 15000 });
  await expect(tip).toHaveText(goal);
  await tip.focus();
  await page.keyboard.press("Enter");
}

async function enable(page, goal) {
  await follow(page, goal);
  const key = page
    .locator('.feature-config .panel__head [role="switch"]')
    .first();
  await expect(key).toHaveAttribute("aria-checked", "false", {
    timeout: 15000,
  });
  await activateCapabilitySwitch(page, key);
  await expect(key).toHaveAttribute("aria-checked", "true", { timeout: 20000 });
}

async function save(page, name) {
  await page.getByLabel("Name", { exact: true }).first().fill(name);
  await button(page, "Save item").click();
  await page.getByRole("heading", { name, exact: true }).first().waitFor();
}

async function account(page) {
  await visit(page, "vault/new/account?uri=https%3A%2F%2Fmail.example.test");
  await button(page, "Password options").click();
  await page
    .getByLabel("Type part of the password yourself", { exact: true })
    .uncheck();
  await save(page, "Example Mail");
  return new URL(page.url()).pathname.slice(base.length);
}

async function model(page, state) {
  await page.addInitScript((initial) => {
    const usage = { state: initial, sessions: 0, prompts: 0 };
    window.testUsage = usage;
    Object.defineProperty(window, "LanguageModel", {
      configurable: true,
      value: {
        availability: async () => usage.state,
        create: async () => {
          usage.sessions++;
          usage.state = "available";
          return {
            prompt: async () => {
              usage.prompts++;
              return JSON.stringify({ action: "navigate", path: "/vault" });
            },
            destroy() {},
            contextWindow: 4096,
            contextUsage: 0,
          };
        },
      },
    });
  }, state);
}

async function commands(page, download) {
  const input = page.locator("#command-bar-input");
  const words = "Could you take me to where my passwords are kept?";
  await input.fill(words);
  await input.press("Enter");
  await enable(page, /on-device AI/);
  assert.equal(await page.evaluate(() => window.testUsage.sessions), 0);
  if (download) {
    await button(page, "Open Support for the on-device model download").click();
    assert.equal(await page.evaluate(() => window.testUsage.sessions), 0);
    await button(page, "Download the on-device model").click();
    await page.waitForFunction(() => window.testUsage.state === "available");
    await page.keyboard.press("Escape");
  }
  await button(page, "Try a command in your own words").click();
  await expect(input).toBeFocused();
  await expect(input).toHaveValue(words);
  assert.equal(await page.evaluate(() => window.testUsage.prompts), 0);
  await input.press("Enter");
  await page.waitForURL(/\/vault$/);
  assert.equal(await page.evaluate(() => window.testUsage.prompts), 1);
}

async function itemType(page) {
  await visit(page, "vault/new/account");
  await follow(page, /Account/);
  const key = page.getByRole("switch", { name: "Account", exact: true });
  await expect(key).toBeFocused();
  await expect(page.locator(".pack-list [data-pack-id]")).toHaveCount(1);
  await key.press("Space");
  await link(page, /Create a new item/).click();
  await save(page, "Example Mail");
  await enable(page, /encrypted vault/);
  await link(page, /Choose a backup service/).click();
  const provider = page
    .getByRole("list", { name: "Backups providers" })
    .getByRole("link", { name: /GitHub/ });
  await expect(provider).toBeFocused();
  await provider.press("Enter");
  await expect(
    page.getByRole("radio", { name: "GitHub App", exact: true }),
  ).toBeChecked({ timeout: 15000 });
}

async function wallet(page) {
  await visit(page, "vault/new/card");
  await save(page, "Travel card");
  await expect(
    page.getByRole("region", { name: "Updating payment details" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: /^Request (password )?rotation$/ }),
  ).toHaveCount(0);
  await enable(page, /spending limits/);
  await link(page, /Create a spending limit/).click();
  await page.getByLabel("Name", { exact: true }).fill("Trip");
  await page.getByLabel(/Spending limit in/).fill("2500");
  await page.getByRole("checkbox", { name: /Travel card/ }).check();
  await button(page, "Save budget").click();
  await page.getByRole("heading", { name: "Trip", exact: true }).waitFor();
  const detail = page.locator(".detail").first();
  await expect(detail).toContainText("2500");
  await link(detail, /Travel card/).click();
  const budget = page.getByLabel("Budget for Travel card");
  await expect(budget.locator("option:checked")).toHaveText("Trip");
  await budget.selectOption({ label: "None" });
  await expect(budget).toHaveValue("");
  await budget.selectOption({ label: "Trip" });
  await expect(budget.locator("option:checked")).toHaveText("Trip");
}

async function checks(page) {
  let requests = 0;
  const headers = { "Access-Control-Allow-Origin": "*" };
  await page.route("https://api.pwnedpasswords.com/range/**", (route) => {
    requests++;
    return route.fulfill({
      headers,
      contentType: "text/plain",
      body: "00000000000000000000000000000000000:0\r\n",
    });
  });
  await page.route("https://api.2fa.directory/v3/totp.json", (route) => {
    requests++;
    return route.fulfill({
      headers,
      json: [["Example Mail", { domain: "mail.example.test", tfa: ["totp"] }]],
    });
  });
  const path = await account(page);
  await visit(page, "vault/health");
  await enable(page, /breach/);
  assert.equal(requests, 0);
  await button(
    page,
    "Check logins against breaches and two-step sites",
  ).click();
  await link(page.locator("#security-checks"), /Example Mail/).click();
  assert(requests >= 2);
  await page.waitForURL((url) => url.pathname.endsWith(path));
}

async function editPassword(page) {
  const path = await account(page);
  await visit(page, `${path}/edit`);
  await page
    .getByLabel("Password", { exact: true })
    .first()
    .fill("changed-for-the-fixture");
  await button(page, "Save item").click();
  await page.waitForURL((url) => url.pathname.endsWith(path));
  await page
    .getByRole("heading", { name: "Example Mail", exact: true })
    .first()
    .waitFor();
  return path;
}

async function dismissReset(page) {
  await editPassword(page);
  const panel = page.getByRole("region", { name: "Rotation" });
  const setup = link(panel, "Turn on password reset");
  await link(page, /remote browser/).waitFor();
  await expect(panel.getByText(/Password reset is off/)).toBeVisible();
  await expect(setup).toHaveCount(0);
  await button(page, "Don't show this suggestion again").click();
  await setup.click();
  await expect(
    page.getByRole("switch", { name: "Password reset", exact: true }),
  ).toBeFocused();
}

async function reset(page) {
  const path = await editPassword(page);
  await enable(page, /remote browser/);
  await page.locator(".reset-setup summary").click();
  const absent = /permission to start automatic password changes/;
  await expect(page.locator(".reset-setup output")).toHaveText(absent, {
    timeout: 15000,
  });
  await visit(page, path);
  await page
    .getByRole("region", { name: "Rotation" })
    .getByRole("button", { name: /Request password rotation/ })
    .click();
  await page
    .getByRole("button", { name: /^Notifications/ })
    .filter({ visible: true })
    .first()
    .click();
  const tray = page.getByRole("dialog", { name: "Notifications" });
  await tray.getByText(absent).first().waitFor();
  assert.equal(await page.evaluate(() => window.testUsage.sessions), 0);
}

async function connections(page) {
  await visit(page, "settings/integrations");
  await enable(page, /Turn on Connections/);
  await link(page, /Choose a service in Integrations/).click();
  const provider = page.locator(".conn-tile a[href]").first();
  await expect(provider).toBeFocused();
  await provider.press("Enter");
  await page.waitForURL(/connections\//);
}

async function live(page) {
  await page
    .context()
    .grantPermissions(["clipboard-read", "clipboard-write"], { origin });
  await visit(page, "vault/new/secret");
  await page.getByLabel("Secret value", { exact: true }).fill("test-only");
  await save(page, "Demo");
  await button(page, "Share").click();
  await page
    .getByRole("menuitem", { name: "Temporary drop", exact: true })
    .click();
  await page
    .getByText("Any browser with the link and code", { exact: true })
    .waitFor();
  await button(page, "Seal and share").click();
  const ready = page.getByRole("region", { name: "Drop ready" });
  await ready.waitFor();
  await expect(ready.locator(".setup-tip")).toHaveCount(0);
  await button(ready, "Copy drop link").click();
  await expect(ready.locator(".setup-tip")).toHaveCount(0);
  await button(ready, "Copy user code").click();
  await enable(page, /live session/);
  await button(page, "Open live sharing").click();
  const dialog = page.getByRole("dialog", { name: "Share personal" });
  await dialog.getByLabel("Share", { exact: true }).selectOption("items");
  await dialog
    .locator(".live-choose label")
    .filter({ hasText: "Demo" })
    .click();
  await dialog
    .getByLabel("Who gets in", { exact: true })
    .selectOption("invite");
  await button(dialog, "Share this vault").click();
  await button(dialog, "Copy the link").waitFor();
}

async function autofill(page) {
  await account(page);
  await page
    .context()
    .grantPermissions(["clipboard-read", "clipboard-write"], { origin });
  await button(page, "Copy password").click();
  await enable(page, /browser extension/);
  await link(page, /Chrome extension/).waitFor();
  await page.getByLabel("Plugin code from the OpenSesame app").waitFor();
}

const walks = loopback
  ? { autofill }
  : {
      commands: (page) => commands(page, false),
      download: (page) => commands(page, true),
      itemType,
      wallet,
      checks,
      reset,
      dismissReset,
      connections,
      live,
      contacts,
      alerts,
    };
const browser = await harness.launch();
try {
  const selected = process.argv
    .slice(2)
    .filter((name) => name !== "--loopback");
  for (const name of selected)
    assert(Object.hasOwn(walks, name), "Unknown setup walk");
  for (const [name, walk] of Object.entries(walks)) {
    if (selected.length && !selected.includes(name)) continue;
    const { page, context } = await harness.newPage(browser, {
      device: { viewport: { width: 1200, height: 900 } },
    });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.name));
    try {
      if (["commands", "download", "reset"].includes(name))
        await model(page, name === "download" ? "downloadable" : "available");
      await page.goto(origin + base);
      // The default vault already has accounts, cards and Connections.
      // Start from Minimal to exercise the two missing-feature paths.
      if (name === "itemType" || name === "connections")
        await chooseMinimal(page);
      await sealLocalOnly(page);
      await walk(page, { visit, button, enable, link });
      assert.deepEqual(errors, []);
      console.log("PASS setup and first use", name);
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
}
