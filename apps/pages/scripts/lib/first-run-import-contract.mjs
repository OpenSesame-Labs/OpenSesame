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

/** A backup the Export key writes, from a vault sealed with a passkey. */
async function exportBackup(h, browser, ORIGIN, BASE, out) {
  const { page, context } = await h.newPage(browser, "exportBackup");
  await page.goto(`${ORIGIN}${BASE}`, { waitUntil: "networkidle" });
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

async function restoreBackup(page, check, snap, step = "F1") {
  const sheet = importSheet(page);
  await sheet.getByText("the passkey", { exact: true }).waitFor();
  check(true, "backup: the sheet names the original passkey");
  await snap(page, `${step}-restore-card`);
  check(
    (await sheet.locator("input[type=password]").count()) === 0,
    "backup: restoring a passkey export never prompts for a password",
  );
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
  await snap(page, `${step}-restored`);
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
  const shared = origin === "https://opensesame-labs.github.io";
  expect(await hasBackupDatabase(page)).toBe(!shared);
  if (shared)
    await page
      .getByRole("button", { name: "Sync to file", exact: true })
      .click();
  await expect(
    page.getByText("File sync is on", { exact: true }),
  ).toBeVisible();
  expect(await page.evaluate(() => window.backupPickerCalls)).toBe(
    shared ? 1 : 0,
  );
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
  const { page, context } = await h.newPage(browser, "syncedBackup");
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
    await importSyncedBackup(page, h, latest);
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

async function importSyncedBackup(page, h, latest) {
  await chooseFile(
    page,
    h.check,
    { name: FILE, text: Buffer.from(latest) },
    "backup",
  );
  await sealLocalOnly(page);
  await sheetOpensByItself(page, h.check, "backup");
  const vault = await restoreBackup(page, h.check, h.snap, "F4");
  h.check(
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
  h.check(
    restored === CANARY.secret,
    "the edited secret value survived reset and import",
  );
  await checkNothingInTheClear(page, h.check, [CANARY.secret, CANARY.name]);
}
