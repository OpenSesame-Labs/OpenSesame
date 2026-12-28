// A vault that begins from a file (ADR 0188), on the production origin: the
// front door's third road holds a backup or a `.env` file while the vault is
// sealed, and the Import sheet opens on it by itself once the vault is open.
// Use the same virtual authenticator across two fresh vaults.

import fs from "node:fs";
import path from "node:path";
import { checkNothingInTheClear } from "./at-rest-contract.mjs";
import { createPage, equipPasskey } from "./front-door.mjs";
import { openNewSecret, sealLocalOnly } from "./pages-journey.mjs";

const CANARY = { name: "Backup canary", secret: "s3cr3t-canary-value" };
const ENV = { API_KEY: "sk-first-run-123", OTHER_TOKEN: "abc-first-run-456" };

async function addSecret(page, { name, secret }) {
  await openNewSecret(page);
  await page.getByLabel("Name", { exact: true }).fill(name);
  await page.getByLabel("Secret value", { exact: true }).fill(secret);
  await page
    .getByRole("button", { name: "Save item", exact: true })
    .first()
    .click();
  await page.waitForTimeout(900);
}

/** A backup the Export key writes, from a vault sealed with a passkey. */
async function exportBackup(h, browser, ORIGIN, BASE, out) {
  const { page, context } = await h.newPage(browser, "exportBackup");
  await page.goto(`${ORIGIN}${BASE}`, { waitUntil: "networkidle" });
  await sealLocalOnly(page);
  await addSecret(page, CANARY);
  await page.getByRole("button", { name: "Export" }).first().click();
  const sheet = page.getByRole("dialog", {
    name: "Export encrypted vault",
    exact: true,
  });
  await sheet.waitFor();
  await sheet
    .getByRole("button", { name: "Backup actions", exact: true })
    .click();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page
      .getByRole("menu", { name: "Backup actions", exact: true })
      .getByRole("menuitem", { name: "Download backup", exact: true })
      .click(),
  ]);
  const file = path.join(out, "first-run-backup.json");
  await download.saveAs(file);
  // Leave the origin before clearing the test vault. The virtual device
  // stays on this tab so the original passkey can still authorize restore.
  const { cdp } = await equipPasskey(page);
  await page.goto("about:blank");
  await cdp.send("Storage.clearDataForOrigin", {
    origin: ORIGIN,
    storageTypes: "all",
  });
  await h.watch("restoreBackup", context);
  await page.goto(`${ORIGIN}${BASE}`, { waitUntil: "networkidle" });
  return {
    page,
    context,
    name: download.suggestedFilename(),
    text: fs.readFileSync(file),
  };
}

/** On the door: choose `file`, which then waits on the create page. */
async function chooseFile(page, check, file, what) {
  await page.getByLabel("Choose a file to import").setInputFiles({
    name: file.name,
    mimeType: file.mimeType ?? "application/octet-stream",
    buffer: file.buffer ?? file.text,
  });
  await page
    .getByText(file.name, { exact: true })
    .first()
    .waitFor({ timeout: 15000 });
  await createPage(page).waitFor({ timeout: 15000 });
  check(
    (await page.getByText(file.name, { exact: true }).count()) === 1,
    `${what}: the create page names the file it is holding`,
  );
  check(
    (await page.getByRole("button", { name: "Sign in instead" }).count()) === 0,
    `${what}: a vault with a file waiting is sealed here, not signed in to`,
  );
}

const importSheet = (page) =>
  page.getByRole("dialog", { name: "Import items" });

/** The sheet the held file opens, with no Import key pressed. */
async function sheetOpensByItself(page, check, what) {
  await importSheet(page).waitFor({ timeout: 20000 });
  check(true, `${what}: the Import sheet opened on the file by itself`);
}

async function closeAndRead(page, sheet) {
  await sheet.getByRole("button", { name: "Done" }).click();
  await page.waitForTimeout(600);
  return page.locator("body").innerText();
}

/** A fresh device at the front door, with the road in view. */
async function openDoor(ctx, name) {
  const { h, browser, ORIGIN, BASE } = ctx;
  const { page, context } = await h.newPage(browser, name);
  await page.goto(`${ORIGIN}${BASE}`, { waitUntil: "networkidle" });
  await page
    .getByRole("button", { name: "Import passwords from a file", exact: true })
    .waitFor({ timeout: 15000 });
  return { page, context };
}

async function restoreBackup(page, check, snap) {
  const sheet = importSheet(page);
  await sheet.getByText("the passkey", { exact: true }).waitFor();
  check(true, "backup: the sheet names the original passkey");
  await snap(page, "F1-restore-card");
  const restore = sheet.getByRole("button", { name: "Restore with passkey" });
  await page.evaluate(() => {
    const get = navigator.credentials.get.bind(navigator.credentials);
    navigator.credentials.get = () => {
      navigator.credentials.get = get;
      return Promise.reject(new DOMException("Cancelled", "NotAllowedError"));
    };
  });
  await restore.click();
  await sheet.locator(".imp__marks").waitFor({ timeout: 15000 });
  check(
    !(await page.locator("body").innerText()).includes(CANARY.name),
    "backup: a cancelled ceremony reveals no item",
  );
  await restore.click();
  await sheet
    .getByText("Restored", { exact: true })
    .waitFor({ timeout: 20000 });
  await snap(page, "F1-restored");
  return closeAndRead(page, sheet);
}

/** F1: an OpenSesame backup, opened by its own passkey in a new vault. */
async function walkBackup(ctx) {
  const { h, browser, ORIGIN, BASE, OUT } = ctx;
  const { check, setStep, snap } = h;
  setStep("F1-backup");
  const backup = await exportBackup(h, browser, ORIGIN, BASE, OUT);
  check(
    !backup.text.includes(CANARY.secret) && !backup.text.includes(CANARY.name),
    "the backup holds ciphertext only",
  );
  const { page, context } = backup;
  await chooseFile(page, check, backup, "backup");
  await snap(page, "F1-seal-holding-backup");
  await sealLocalOnly(page);
  await sheetOpensByItself(page, check, "backup");
  const vault = await restoreBackup(page, check, snap);
  check(
    vault.includes(`${CANARY.name}.secret`),
    "backup: the item sealed in the other vault is here, opened by its own passkey",
  );
  setStep("F1-at-rest");
  await checkNothingInTheClear(page, check, [CANARY.secret, CANARY.name]);
  await context.close();
}

/** F2: a .env file, from the door. */
async function walkEnv(ctx) {
  const { check, setStep, snap } = ctx.h;
  setStep("F2-env");
  const { page, context } = await openDoor(ctx, "importEnv");
  const text = Object.entries(ENV)
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");
  await chooseFile(
    page,
    check,
    { name: "app.env", mimeType: "text/plain", buffer: Buffer.from(text) },
    "env",
  );
  await sealLocalOnly(page);
  await sheetOpensByItself(page, check, "env");
  const sheet = importSheet(page);
  const commit = sheet.getByRole("button", { name: /^Import 2 items/ });
  await commit.waitFor({ timeout: 15000 });
  await snap(page, "F2-env-preview");
  await commit.click();
  await sheet
    .getByText("Imported", { exact: true })
    .waitFor({ timeout: 20000 });
  const vault = await closeAndRead(page, sheet);
  check(
    Object.keys(ENV).every((key) => vault.includes(`${key}.secret`)),
    "env: every key of the .env file is a secret in the new vault",
  );
  setStep("F2-at-rest");
  await checkNothingInTheClear(page, check, Object.values(ENV));
  await context.close();
}

/** F3: changing one's mind gives the door back. */
async function walkRemove(ctx) {
  const { check, setStep } = ctx.h;
  setStep("F3-remove");
  const { page, context } = await openDoor(ctx, "cancelImport");
  await chooseFile(
    page,
    check,
    { name: "app.env", mimeType: "text/plain", buffer: Buffer.from("A=1\n") },
    "remove",
  );
  await page.getByRole("button", { name: "Remove file" }).click();
  await page
    .getByText("app.env", { exact: true })
    .waitFor({ state: "detached", timeout: 15000 });
  const roads = await page
    .getByRole("button", {
      name: /^(Create my vault|Import passwords from a file)$/,
    })
    .count();
  check(roads === 2, "remove: the door is back, with every road on it");
  await context.close();
}

export async function walkFirstRunImport(ctx) {
  await walkBackup(ctx);
  await walkEnv(ctx);
  await walkRemove(ctx);
}
