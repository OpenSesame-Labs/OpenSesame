/** The joiner save a three-process edit session walks, and what the owner sees. */
import { expect } from "@playwright/test";

/** Replace one shared field from the joiner's catalog. */
export async function joinerSaves(page, { label, value }) {
  await page.getByRole("button", { name: `Edit ${label}` }).click();
  await page.getByLabel(`New ${label}`).fill(value);
  await page.getByRole("button", { name: `Save ${label}` }).click();
  await expect(page.getByText(value, { exact: true })).toBeVisible({
    timeout: 45_000,
  });
}

/**
 * The owner's log records the save, then the open vault shows the new secret.
 * `previous` must no longer be on that item.
 */
export async function ownerSeesSave(page, { name, value, previous }) {
  await expect(
    page.getByRole("img", { name: /Ada · edit · GitHub value/ }),
  ).toBeVisible({ timeout: 20_000 });
  // The live panel is a sheet, which covers the tree, over the vault or over
  // Settings, which replaces the tree.
  const sheet = page.getByRole("dialog", { name: "Share personal" });
  if (await sheet.isVisible()) {
    await sheet.getByRole("button", { name: "Close", exact: true }).click();
    await sheet.waitFor({ state: "detached" });
  }
  const back = page.getByRole("treeitem", { name: "Back to vault" });
  if (await back.isVisible().catch(() => false)) await back.click();
  await page.getByRole("treeitem", { name: "Vault", exact: true }).click();
  await page.getByRole("treeitem", { name: new RegExp(name) }).click();
  await page.getByRole("button", { name: "Reveal secret value" }).click();
  await expect(page.getByText(value, { exact: true })).toBeVisible({
    timeout: 20_000,
  });
  expect(await page.getByText(previous, { exact: true }).count()).toBe(0);
}
