/** The same local people and browser passkeys as the trusted-unlock and
 * Access walks. Only the test browser sees the temporary enrollment data. */
import assert from "node:assert/strict";
import { expect } from "@playwright/test";
import { enterEnrollmentCode, readSeed } from "./auth-flow-enroll.mjs";
import { equipPasskey } from "./front-door.mjs";
import { activateCapabilitySwitch, addCapabilities } from "./pages-journey.mjs";
import { totp } from "./totp.mjs";

export async function contacts(page, { visit, button, enable, link }) {
  await equipPasskey(page);
  await visit(page, "settings/security");
  const row = page
    .locator(".sw--method", { hasText: "Authenticator app" })
    .first();
  await button(row, "Add").click();
  const secret = await readSeed(page, assert);
  await button(page, "I scanned it").click();
  await enterEnrollmentCode(page, totp(secret));
  await button(page, "I saved them").click();
  await enable(page, /trusted contacts/);
  await link(page, /Turn on Directory|Add a person for your circle/).waitFor();
  const directory = link(page, /Turn on Directory/);
  if (await directory.isVisible()) {
    await directory.click();
    const key = page
      .locator('.feature-config .panel__head [role="switch"]')
      .first();
    await expect(key).toHaveAttribute("aria-checked", "false");
    await activateCapabilitySwitch(page, key);
  }
  await link(page, /Add a person for your circle/).click();
  await page.getByLabel("Name", { exact: true }).fill("Ada");
  await button(page, "Save changes").click();
  await link(page, /Choose people and enroll passkeys/).click();
  await button(page, "Start a circle").click();
  await button(page, "Enroll a passkey for Ada").click();
  await expect(page.getByRole("checkbox", { name: "Ada" })).toBeChecked({
    timeout: 15000,
  });
  await expect(page.getByLabel("Required approvals")).toHaveValue("1");
  await button(page, "Save the circle").click();
  await page.locator(".tc-row").filter({ hasText: "Ada" }).waitFor();
}

async function registration(page, { visit, button }) {
  await addCapabilities(page, ["Directory provisioning"]);
  async function create(view, name) {
    await visit(page, `identity?view=${view}&action=new`);
    await page.getByLabel("Name", { exact: true }).fill(name);
    await button(page, "Save changes").click();
    await page.getByRole("heading", { name, exact: true }).first().waitFor();
  }
  await create("people", "Ada");
  await page.locator("summary", { hasText: "Passkeys" }).first().click();
  await button(page, "Enroll passkey").click();
  const status = page.getByRole("status", { name: "Passkey status" });
  await expect(status).toContainText("Passkey created", { timeout: 18000 });
  await button(page, "Keep sign-in only").click();
  await expect(status).toContainText("Sign-in only");
  await create("organization", "Example Org");
  await page.locator("summary", { hasText: "Members" }).first().click();
  await page
    .getByRole("combobox", { name: "Person or agent" })
    .selectOption({ label: "Ada" });
  await button(page, "Add member").click();
  await button(page, "Remove member").waitFor();
  await create("service-accounts", "Example App");
  await page
    .locator("summary", { hasText: "Application registration" })
    .first()
    .click();
  await page
    .getByLabel("Organization", { exact: true })
    .selectOption({ label: "Example Org" });
  await page
    .getByLabel("Return address after sign-in")
    .fill("https://app.example.test/signin");
  await button(page, "Save registration").click();
  await page.getByText(/Registered locally/).waitFor();
}

export async function alerts(page, actions) {
  const { visit, button, enable } = actions;
  await equipPasskey(page);
  await registration(page, actions);
  await visit(page, "access?view=requests");
  await button(page, "New local request").click();
  await page
    .getByLabel("Requesting identity")
    .selectOption({ label: await option(page, "principalId", "Ada") });
  await page.locator("select[name=applicationId]").selectOption({
    label: await option(page, "applicationId", "Example App"),
  });
  const reason = page.getByLabel("Reason", { exact: true });
  await reason.fill("Review draft");
  // A missing sign-in must leave the form usable, with no setup suggestion.
  await button(page, "Create local request").click();
  await page
    .getByRole("button", { name: /^Notifications/ })
    .filter({ visible: true })
    .first()
    .click();
  const tray = page.getByRole("dialog", { name: "Notifications" });
  await tray.getByText(/Authenticate the requesting identity/).waitFor();
  await page.keyboard.press("Escape");
  await expect(page.locator(".setup-tip")).toHaveCount(0);
  await expect(reason).toBeEditable();
  await button(page, "Sign in locally").click();
  await expect(page.getByLabel("Local session status")).toContainText(
    "Signed in locally",
    { timeout: 15000 },
  );
  await expect(reason).toHaveValue("Review draft");
  await button(page, "Create local request").click();
  await enable(page, /notified/);
  const toggle = page.getByRole("switch", { name: /tab title and badge/ });
  await expect(toggle).toBeChecked();
  await expect.poll(() => page.title(), { timeout: 12000 }).toMatch(/^\(1\)/);
  await toggle.click();
  await expect.poll(() => page.title()).not.toMatch(/^\(1\)/);
  await toggle.click();
  await expect.poll(() => page.title()).toMatch(/^\(1\)/);
}

async function option(page, field, name) {
  return page
    .locator(`select[name=${field}] option`)
    .filter({ hasText: name })
    .evaluate((node) => node.label);
}
