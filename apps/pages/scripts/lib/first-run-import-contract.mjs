// A vault that begins from a file (ADR 0188), on the production origin: the
// front door's third road holds a backup or a `.env` file while the vault is
// sealed, and the Import sheet opens on it by itself once the vault is open.
// Real file chooser, real seal, real WebCrypto — and the proof that matters:
// a PIN-sealed backup written by one vault is opened by its own PIN in
// another, sealed under a different PIN, and the wrong PIN opens nothing.

import fs from "node:fs";
import path from "node:path";
import { checkNothingInTheClear } from "./at-rest-contract.mjs";
import { createPage, openDeviceKeyForm, remindMeLater } from "./front-door.mjs";
import { nativeVisit } from "./native-browser-catalog-journey.mjs";
import {
  PIN,
  lockVault,
  openNewSecret,
  sealWithPin,
  unlockWithPin,
  waitOpen,
} from "./pages-journey.mjs";
import { expect } from "./patient-expect.mjs";
import { toTheList } from "./phone-vault.mjs";

/** A second PIN, so a restore that "worked" could not be the same key twice. */
const TARGET_PIN = "13579246";
const CANARY = { name: "Backup canary", secret: "s3cr3t-canary-value" };
const ENV = { API_KEY: "sk-first-run-123", OTHER_TOKEN: "abc-first-run-456" };
const WRONG_PIN_MESSAGE = "That credential did not unlock the vault.";

async function addSecret(page, { name, secret }) {
  await openNewSecret(page);
  await save(page, name, secret);
}

/** A backup the Export key writes, from a vault sealed with `PIN`. */
async function exportBackup(h, browser, ORIGIN, BASE, out) {
  const { page, context } = await h.newPage(browser);
  await page.goto(`${ORIGIN}${BASE}`, { waitUntil: "networkidle" });
  await sealWithPin(page);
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
  await context.close();
  return { name: download.suggestedFilename(), text: fs.readFileSync(file) };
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

async function sealAt(page, pin) {
  await openDeviceKeyForm(page);
  await page.getByRole("tab", { name: "PIN" }).click();
  await page.getByLabel("Device PIN", { exact: true }).fill(pin);
  await page.getByLabel("Confirm PIN", { exact: true }).fill(pin);
  await page.getByRole("button", { name: "Create vault with PIN" }).click();
  await waitOpen(page);
  await remindMeLater(page);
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

/** The backup's own PIN opens it; a well-formed PIN that is not its own opens nothing. */
async function restoreWithPins(page, check, snap, step) {
  const sheet = importSheet(page);
  await sheet.getByText("the PIN", { exact: true }).waitFor();
  check(true, "backup: the sheet says the backup opens with its PIN");
  await snap(page, `${step}-restore-card`);

  await sheet.getByLabel("PIN", { exact: true }).fill(TARGET_PIN);
  await sheet.getByRole("button", { name: "Restore items" }).click();
  await sheet
    .getByRole("img", { name: WRONG_PIN_MESSAGE })
    .waitFor({ timeout: 15000 });
  check(true, "backup: a PIN that is not the backup's is refused");
  check(
    (await sheet.getByLabel("PIN", { exact: true }).inputValue()) === "",
    "backup: the refused PIN is emptied from the field",
  );

  await sheet.getByLabel("PIN", { exact: true }).fill(PIN);
  await sheet.getByRole("button", { name: "Restore items" }).click();
  await sheet
    .getByText("Restored", { exact: true })
    .waitFor({ timeout: 20000 });
  await snap(page, `${step}-restored`);
  return closeAndRead(page, sheet);
}

/** F1: an OpenSesame backup, opened by its own PIN in a new vault. */
async function walkBackup(ctx) {
  const { h, browser, ORIGIN, BASE, OUT } = ctx;
  h.setStep("F1-backup");
  const backup = await exportBackup(h, browser, ORIGIN, BASE, OUT);
  await restoreBackup(ctx, backup, "F1");
}

export async function walkSyncedBackup(ctx) {
  ctx.h.setStep("F4-file-sync");
  const backup = await syncBackup(ctx, CANARY);
  await restoreBackup(ctx, backup, "F4");
}

async function restoreBackup(ctx, backup, step) {
  const { check, setStep, snap } = ctx.h;
  check(
    !backup.text.includes(CANARY.secret) && !backup.text.includes(CANARY.name),
    "the backup holds ciphertext only",
  );
  const { page, context } = await openDoor(ctx);
  await chooseFile(page, check, backup, "backup");
  await snap(page, `${step}-seal-holding-backup`);
  await sealAt(page, TARGET_PIN);
  await sheetOpensByItself(page, check, "backup");
  const vault = await restoreWithPins(page, check, snap, step);
  check(
    vault.includes(`${CANARY.name}.secret`),
    "backup: the item sealed in the other vault is here, opened by its own PIN",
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
  await context.close();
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
  await sealAt(page, TARGET_PIN);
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
const FILE = "fixture-vault.backup.json";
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
}

async function read(page) {
  return page.evaluate(async (name) => {
    const root = await navigator.storage.getDirectory();
    const handle = await root.getFileHandle(name);
    return (await handle.getFile()).text();
  }, FILE);
}

async function save(page, name, secret) {
  await page.getByLabel("Name", { exact: true }).fill(name);
  await page.getByLabel("Secret value", { exact: true }).fill(secret);
  await page.getByRole("button", { name: "Save item", exact: true }).click();
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
}

async function syncBackup({ h, browser, ORIGIN, BASE }, canary) {
  const { page, context } = await h.newPage(browser);
  try {
    await page.addInitScript((name) => {
      let first = !sessionStorage.getItem("fixture-denied");
      window.showSaveFilePicker = async () => {
        if (first) {
          first = false;
          sessionStorage.setItem("fixture-denied", "1");
          throw new DOMException("Permission denied", "NotAllowedError");
        }
        const root = await navigator.storage.getDirectory();
        return root.getFileHandle(name, { create: true });
      };
    }, FILE);
    await page.goto(ORIGIN + BASE, { waitUntil: "networkidle" });
    await sealWithPin(page, connect);
    const initial = await read(page);
    await nativeVisit(page, BASE, "vault/new/secret");
    await save(page, OLD, FIRST);
    const itemPath = new URL(page.url()).pathname.slice(BASE.length);
    await expect.poll(async () => (await read(page)) !== initial).toBe(true);
    const created = await read(page);
    await lockVault(page);
    // Reopen at the published entry point. GitHub Pages serves deep links as 404s.
    await page.goto(ORIGIN + BASE, { waitUntil: "networkidle" });
    await unlockWithPin(page);
    await nativeVisit(page, BASE, BACKUPS);
    await expect(
      page.getByText("File sync is on", { exact: true }),
    ).toBeVisible();
    await nativeVisit(page, BASE, itemPath);
    await page.getByRole("link", { name: "Edit", exact: true }).click();
    await save(page, canary.name, canary.secret);
    await expect.poll(async () => (await read(page)) !== created).toBe(true);
    const edited = await read(page);
    await expect(page.getByLabel("Vault backup")).toHaveCount(0);
    await expect(page.locator('[data-setup-topic="backup"]')).toHaveCount(0);
    const forbidden = [FIRST, OLD, canary.name, canary.secret];
    h.check(
      !forbidden.some(
        (value) => created.includes(value) || edited.includes(value),
      ),
      "file sync keeps names and values encrypted",
    );
    await checkNothingInTheClear(page, h.check, forbidden, [
      "idb:opensesame.backup-files/bindings/binding",
    ]);
    await nativeVisit(page, BASE, BACKUPS);
    await page.getByRole("button", { name: "Stop sync", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Sync to file", exact: true }),
    ).toBeEnabled();
    await nativeVisit(page, BASE, "vault/new/secret");
    await save(page, "After disconnect", "fixture-new-secret");
    await expect(page.getByLabel("Vault backup")).toBeVisible();
    h.check((await read(page)) === edited, "Stop sync preserves the last file");
    await reconnectFromReminder(page);
    const latest = await read(page);
    h.check(
      latest !== edited,
      "reconnecting captures the change made while disconnected",
    );
    await resetKeepingFile(page, h, latest);
    return { name: FILE, text: Buffer.from(latest) };
  } finally {
    await context.close();
  }
}

async function resetKeepingFile(page, h, latest) {
  await lockVault(page);
  await page.getByRole("button", { name: "Reset this browser?" }).click();
  await page.getByRole("button", { name: "Erase this browser" }).click();
  await createPage(page).waitFor({ timeout: 30000 });
  const forgotten = await page.evaluate(
    async () =>
      !(await indexedDB.databases()).some(
        (db) => db.name === "opensesame.backup-files",
      ),
  );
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
