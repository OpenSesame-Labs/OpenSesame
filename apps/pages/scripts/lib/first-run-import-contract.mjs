// A vault that begins from a file (ADR 0188), on the production origin: the
// front door's third road holds a backup or a `.env` file while the vault is
// sealed, and the Import sheet opens on it by itself once the vault is open.
// Real file chooser, real seal, real WebCrypto — and the proof that matters:
// restoring a backup with its original passkey.

import fs from "node:fs";
import path from "node:path";
import {
  BACKUP_FIXTURE as FILE,
  changedBody,
  checkBackupStorage,
  checkNothingInTheClear,
  hasBackupDatabase,
  installBackupPicker,
  readBackupFixture as read,
} from "./at-rest-contract.mjs";
import { createPage, equipPasskey, remindMeLater } from "./front-door.mjs";
import { nativeVisit } from "./native-browser-catalog-journey.mjs";
import {
  lockVault,
  openNewSecret,
  sealLocalOnly,
  unlockWithPasskey,
  waitOpen,
} from "./pages-journey.mjs";
import { expect } from "./patient-expect.mjs";
import { toTheList } from "./phone-vault.mjs";

const CANARY = { name: "Backup canary", secret: "s3cr3t-canary-value" };
const ENV = { API_KEY: "sk-first-run-123", OTHER_TOKEN: "abc-first-run-456" };

async function addSecret(page, { name, secret }) {
  await page.getByLabel("Name", { exact: true }).fill(name);
  await page.getByLabel("Secret value", { exact: true }).fill(secret);
  await page.getByRole("button", { name: "Save item", exact: true }).click();
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
}

async function exportBackup(page, out) {
  await sealLocalOnly(page);
  await openNewSecret(page);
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
  return { name: download.suggestedFilename(), file };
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
async function openDoor(ctx) {
  const { h, browser, ORIGIN, BASE } = ctx;
  const { page, context } = await h.newPage(browser);
  await page.goto(`${ORIGIN}${BASE}`, { waitUntil: "networkidle" });
  await page
    .getByRole("button", { name: "Import passwords from a file", exact: true })
    .waitFor({ timeout: 15000 });
  return { page, context };
}

async function walkBackup(ctx) {
  const { h, ORIGIN, BASE, OUT } = ctx;
  h.setStep("F1-backup");
  const { page, context } = await openDoor(ctx);
  try {
    const { name, file } = await exportBackup(page, OUT);
    const { cdp } = await equipPasskey(page);
    await cdp.send("Storage.clearDataForOrigin", {
      origin: ORIGIN,
      storageTypes: "all",
    });
    await page.goto(ORIGIN + BASE, { waitUntil: "networkidle" });
    await createPage(page).waitFor();
    await restoreBackup(ctx, { name, text: fs.readFileSync(file) }, "F1", page);
  } finally {
    await context.close();
  }
}

async function restoreBackup(ctx, backup, step, page) {
  const { check, setStep, snap } = ctx.h;
  check(
    !backup.text.includes(CANARY.secret) && !backup.text.includes(CANARY.name),
    "the backup holds ciphertext only",
  );
  await chooseFile(page, check, backup, "backup");
  await snap(page, `${step}-seal-holding-backup`);
  await sealLocalOnly(page);
  await sheetOpensByItself(page, check, "backup");
  const vault = await restorePasskey(page);
  check(
    vault.includes(`${CANARY.name}.secret`),
    "backup: the item sealed in the other vault is here, opened by its original credential",
  );
  if (step === "F4") {
    check(
      vault.includes("After disconnect.secret"),
      "the reconnected snapshot restored the last saved item",
    );
    await page
      .getByText(`${CANARY.name}.secret`, { exact: true })
      .first()
      .click();
    await page.getByRole("link", { name: "Edit", exact: true }).click();
    const restored = await page
      .getByLabel("Secret value", { exact: true })
      .inputValue();
    check(
      restored === CANARY.secret,
      "the edited secret value survived reset and import",
    );
  }
  setStep(`${step}-at-rest`);
  await checkNothingInTheClear(page, check, [CANARY.secret, CANARY.name]);
}

async function restorePasskey(page) {
  const sheet = importSheet(page);
  await sheet.getByRole("button", { name: "Restore with passkey" }).click();
  await expect(sheet.getByText("Restored", { exact: true })).toBeVisible();
  return closeAndRead(page, sheet);
}

/** F2: a .env file, from the door. */
async function walkEnv(ctx) {
  const { check, setStep, snap } = ctx.h;
  setStep("F2-env");
  const { page, context } = await openDoor(ctx);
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
  const { page, context } = await openDoor(ctx);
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
  await walkSyncedBackup(ctx);
}

const BACKUPS = "settings/integrations#integration-backups";
const OLD = "Before rotation";
const FIRST = "fixture-before-rotation";

async function connect(page) {
  const sheet = page.getByRole("dialog", { name: "Back up your vault" });
  const sync = sheet.getByRole("button", { name: "Sync to file", exact: true });
  await expect(sync).toBeFocused();
  await expect(sheet).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("status").filter({ hasText: /wasn’t granted/ }),
  ).toBeVisible();
  await expect(sheet).toBeVisible();
  await expect(sync).toBeFocused();
  await sync.click();
  await expect(sheet).toBeHidden();
}

async function reopenFileSync(page, origin, base) {
  await lockVault(page);
  await page.goto(origin + base, { waitUntil: "networkidle" });
  await unlockWithPasskey(page);
  await nativeVisit(page, base, BACKUPS);
  await page.getByRole("button", { name: "Sync to file", exact: true }).click();
  const stop = page.getByRole("button", { name: "Stop sync" });
  await expect(stop).toBeFocused();
}

async function createSynced(page) {
  await equipPasskey(page);
  await page.getByRole("button", { name: "Create my vault" }).click();
  await waitOpen(page);
  await remindMeLater(page, connect);
}

export async function walkSyncedBackup(ctx) {
  ctx.h.setStep("F4-file-sync");
  const { h, browser, ORIGIN, BASE } = ctx;
  const { page, context } = await h.newPage(browser);
  try {
    await installBackupPicker(page);
    await page.goto(ORIGIN + BASE, { waitUntil: "networkidle" });
    await createSynced(page);
    const initial = await read(page);
    await nativeVisit(page, BASE, "vault/new/secret");
    await addSecret(page, { name: OLD, secret: FIRST });
    const itemPath = new URL(page.url()).pathname.slice(BASE.length);
    await expect
      .poll(async () => changedBody(await read(page), initial))
      .toBe(true);
    const created = await read(page);
    await checkBackupStorage(page, h.check, [FIRST, OLD]);
    await reopenFileSync(page, ORIGIN, BASE);
    await nativeVisit(page, BASE, itemPath);
    await page.getByRole("link", { name: "Edit", exact: true }).click();
    await addSecret(page, CANARY);
    await expect
      .poll(async () => changedBody(await read(page), created))
      .toBe(true);
    const edited = await read(page);
    await expect(page.getByLabel("Vault backup")).toHaveCount(0);
    await expect(page.locator('[data-setup-topic="backup"]')).toHaveCount(0);
    const forbidden = [FIRST, OLD, CANARY.name, CANARY.secret];
    await checkBackupStorage(page, h.check, forbidden, [created, edited]);
    await nativeVisit(page, BASE, BACKUPS);
    await page.getByRole("button", { name: "Stop sync", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Sync to file", exact: true }),
    ).toBeFocused();
    await nativeVisit(page, BASE, "vault/new/secret");
    await addSecret(page, { name: "After disconnect", secret: "new-value" });
    await expect(page.getByLabel("Vault backup")).toBeVisible();
    h.check((await read(page)) === edited, "Stop sync preserves the last file");
    await reconnectFromReminder(page);
    const latest = await read(page);
    h.check(
      changedBody(latest, edited),
      "reconnecting captures the change made while disconnected",
    );
    await resetKeepingFile(page, h, latest);
    await restoreBackup(
      ctx,
      { name: FILE, text: Buffer.from(latest) },
      "F4",
      page,
    );
  } finally {
    await context.close();
  }
}

async function resetKeepingFile(page, h, latest) {
  await lockVault(page);
  await page.getByRole("button", { name: "Reset this browser?" }).click();
  await page.getByRole("button", { name: "Erase this browser" }).click();
  await createPage(page).waitFor({ timeout: 30000 });
  const forgotten = !(await hasBackupDatabase(page));
  h.check(forgotten, "reset forgets the file binding");
  h.check((await read(page)) === latest, "reset leaves the chosen file intact");
}

async function reconnectFromReminder(page) {
  const viewport = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 800 });
  await toTheList(page);
  await expect(page.getByLabel("Vault backup")).toBeVisible();
  await page
    .getByRole("link", { name: "New item", exact: true })
    .click({ trial: true });
  if (viewport) await page.setViewportSize(viewport);
  await page
    .getByLabel("Vault backup")
    .getByRole("button", { name: "Sync to file" })
    .click();
  await expect(page.getByLabel("Vault backup")).toHaveCount(0);
}
