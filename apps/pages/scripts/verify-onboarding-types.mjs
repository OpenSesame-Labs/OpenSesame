/** Fresh vault through connector setup, with only the remote provider simulated. */

import assert from "node:assert/strict";
import path from "node:path";
import { expect } from "@playwright/test";
import { continueWithoutBackup } from "./lib/front-door.mjs";
import { phoneContext } from "./lib/mobile-contract.mjs";
import { routeNativeApiAuthority } from "./lib/native-browser-api-authority.mjs";
import { fillNativeApiFixture } from "./lib/native-browser-api-journey.mjs";
import { nativeVisit } from "./lib/native-browser-catalog-journey.mjs";
import {
  OWN_PASSWORD,
  openSettingsCategory,
  waitOpen,
} from "./lib/pages-journey.mjs";
import { createHarness } from "./lib/static-origin-harness.mjs";

const origin = "https://opensesame-labs.github.io";
const base = process.env.VITE_BASE ?? "/OpenSesame/";
const dist = path.resolve(
  import.meta.dirname,
  "..",
  process.env.PAGES_VERIFY_DIST ?? "dist",
);
const harness = createHarness({ dist, origin, base });
const types = [
  "API credential",
  "API key",
  "Database",
  "OAuth client",
  "Server",
  "SSH key",
  "Token",
];
const browser = await harness.launch();

function offer(page, name) {
  return page.getByRole("button", {
    name: `Install ${name} type`,
    exact: true,
  });
}

async function checkTypes(page, installed) {
  await openSettingsCategory(page, "Item types");
  await expect(
    page.locator('[data-guide-targets~="settings.account-ready"]'),
  ).toBeVisible();
  for (const name of types) {
    const toggle = page.getByRole("switch", { name, exact: true });
    await expect(toggle).toHaveAttribute(
      "aria-checked",
      String(installed.includes(name)),
    );
    await expect(toggle).toHaveAttribute("aria-busy", "false");
  }
}

async function install(page, name, phone) {
  const button = offer(page, name);
  await expect(button).toBeVisible();
  if (phone) await button.tap();
  else await button.press("Enter");
  await expect(
    page.getByText(`${name} is available in your vault.`, { exact: true }),
  ).toBeVisible();
}

function gitMode(page, name) {
  return page.getByRole("radio", { name, exact: true });
}

async function createVault(page) {
  await page.goto(origin + base);
  await page.getByLabel("Password", { exact: true }).fill(OWN_PASSWORD);
  await page.getByLabel("Type it again", { exact: true }).fill(OWN_PASSWORD);
  await page.getByRole("button", { name: "Create my vault" }).click();
  const sheet = page.getByRole("dialog", { name: "Save your recovery key" });
  await sheet.getByRole("button", { name: "I’ve saved it" }).click();
  await continueWithoutBackup(page);
  await waitOpen(page);
  console.log("Created vault and acknowledged recovery key");
}

async function offersFollowGit(page, phone) {
  const mode = (name) => gitMode(page, name);
  await nativeVisit(page, base, "connections/git");
  await mode("HTTPS token").waitFor();
  await expect(offer(page, "Token")).toBeVisible();
  await expect(offer(page, "SSH key")).toHaveCount(0);
  await mode("SSH private key").check();
  await expect(offer(page, "SSH key")).toBeVisible();
  await expect(offer(page, "Token")).toHaveCount(0);
  await mode("SSH agent").check();
  await expect(offer(page, "SSH key")).toHaveCount(0);
  await mode("SSH private key").check();
  await install(page, "SSH key", phone);
  console.log("SSH prompt follows private key authentication");
}

async function connectAlgolia(page, context, phone) {
  const authority = await routeNativeApiAuthority(context, harness);
  const fixture = authority.fixtures.find(
    (row) => row.providerId === "algolia",
  );
  assert.ok(fixture);
  await nativeVisit(page, base, "connections/algolia");
  await page
    .getByRole("heading", { name: fixture.name, exact: true })
    .waitFor();
  const radio = page.getByRole("radio", { name: "API Key", exact: true });
  if (await radio.count()) await radio.check();
  await expect(offer(page, "API key")).toBeVisible();
  await fillNativeApiFixture(page, fixture);
  const before = authority.state.calls.length;
  if (!phone) await install(page, "API key", phone);
  assert.equal(authority.state.calls.length, before);
  await page
    .getByRole("button", {
      name: `Verify and connect ${fixture.name}`,
      exact: true,
    })
    .click();
  await page
    .getByRole("img", { name: /^Algolia (connected|access verified)$/ })
    .waitFor();
  assert.ok(
    authority.state.calls.some((call) => call.providerId === "algolia"),
  );
  console.log(
    "Connected to test provider",
    phone ? "without installing" : "after installing",
  );
}

async function unlockAgain(page) {
  await page.reload();
  const password = page.getByLabel(/password/i).first();
  await password.fill(OWN_PASSWORD);
  await password.press("Enter");
  await page
    .getByRole("button", { name: "Lock vault" })
    .locator("visible=true")
    .first()
    .waitFor();
}

async function offersFollowOauth(page, phone) {
  await nativeVisit(page, base, "connections/agentmail");
  await page.getByRole("radio", { name: "Bring Your Own OAuth App" }).check();
  const auth = page.getByLabel("Token endpoint authentication", {
    exact: true,
  });
  await auth.selectOption("none");
  await expect(offer(page, "OAuth client")).toHaveCount(0);
  await auth.selectOption("client_secret_basic");
  await install(page, "OAuth client", phone);
}

/** Where the walk stood when it failed. */
async function reportPlace(page) {
  console.log(
    "At",
    new URL(page.url()).pathname,
    await page.getByRole("heading").allTextContents(),
  );
  console.log(
    await page
      .getByRole("radio")
      .evaluateAll((nodes) => nodes.map((node) => node.textContent)),
  );
}

async function walk(phone) {
  const { page, context } = await harness.newPage(browser, {
    device: phone ? phoneContext({ width: 390, height: 844 }) : undefined,
  });
  page.setDefaultTimeout(90000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.name));
  try {
    await createVault(page);
    await checkTypes(page, []);
    console.log("Fresh vault has everyday types only");
    await offersFollowGit(page, phone);
    await connectAlgolia(page, context, phone);
    await unlockAgain(page);
    await checkTypes(page, phone ? ["SSH key"] : ["SSH key", "API key"]);
    await nativeVisit(page, base, "connections/git");
    await gitMode(page, "SSH private key").check();
    await expect(offer(page, "SSH key")).toHaveCount(0);
    await offersFollowOauth(page, phone);
    await checkTypes(
      page,
      phone
        ? ["SSH key", "OAuth client"]
        : ["SSH key", "API key", "OAuth client"],
    );
    console.log("OAuth prompt follows client secret selection");
    assert.deepEqual(errors, []);
    console.log("Choices survived reload", phone ? "phone" : "desktop");
  } catch (error) {
    await reportPlace(page);
    throw error;
  } finally {
    await context.close();
  }
}
try {
  await walk(false);
  await walk(true);
} finally {
  await browser.close();
}
