/**
 * Shared WebKit walks for the idle unlock guide and action-gated Next.
 * Chromium is used only to seal a passkey vault; WebKit is what the checks run in.
 */

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium, devices, webkit } from "@playwright/test";
import { findChromium } from "../duress/find-chromium.mjs";
import { checkTutorialNextBlocked } from "./tutorial-measure.mjs";
import { startTutorial } from "./tutorial-walk.mjs";
import {
  confirmMinimal,
  dismissGateOffers,
  finishCustom,
} from "./verification-checklist-setup.mjs";

export const PATIENCE = { timeout: 90_000 };

export const SETUP_LABEL = {
  minimal: "Minimal",
  default: "Default",
  custom: "Custom",
  full: "Full",
};

export const SWEEP_DEVICES = {
  iphone: devices["iPhone 13"],
  ipad: devices["iPad (gen 7)"],
};

export const VAULT_AUTHENTICATOR = {
  protocol: "ctap2",
  ctap2Version: "ctap2_1",
  transport: "internal",
  hasResidentKey: true,
  hasUserVerification: true,
  isUserVerified: true,
  automaticPresenceSimulation: true,
  hasPrf: true,
};

const emptyShot = async () => "";
const emptyRecord = { checks: [] };

/**
 * Ephemeral WebKit contexts are private-browsing storage: OPFS rejects
 * `getDirectory` and the app stays on the boot screen. A persistent profile
 * is the store Safari uses outside a private window (same as
 * `verify-ios-editor-add-row.mjs`).
 */
export async function openWebKitDevice(name, options = {}) {
  const device = { ...SWEEP_DEVICES[name] };
  delete device.defaultBrowserType;
  const userDataDir = mkdtempSync(path.join(tmpdir(), "unlock-idle-webkit-"));
  return webkit.launchPersistentContext(userDataDir, {
    headless: true,
    ...device,
    serviceWorkers: "block",
    ...options,
  });
}

/** Chromium only seals the passkey. WebKit cannot host a virtual authenticator. */
export async function launchSealChromium() {
  const found = findChromium();
  if (!found.path) {
    throw new Error(
      "no Chromium binary for the passkey seal (set PLAYWRIGHT_CHROMIUM)",
    );
  }
  return chromium.launch({
    executablePath: found.path,
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });
}

/**
 * The sealed vault lives in origin-private files under the device at-rest
 * key. `storageState` copies neither OPFS nor a usable wrapping key, so a
 * WebKit context rebuilds that key around the same data-key bytes.
 */
const AT_REST_DATABASE = "opensesame-at-rest";
const AT_REST_WRAP = "opensesame.at-rest.wrap.v1";

export async function lockOpenVault(page) {
  const lock = page
    .getByRole("button", { name: "Lock vault" })
    .locator("visible=true")
    .first();
  await lock.click();
  await page
    .getByRole("button", { name: /Unlock/ })
    .first()
    .waitFor(PATIENCE);
}

export async function readOriginPrivateFiles(page) {
  return page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const files = [];
    const encode = (bytes) => {
      let binary = "";
      const size = 0x8000;
      for (let index = 0; index < bytes.length; index += size) {
        binary += String.fromCharCode(...bytes.subarray(index, index + size));
      }
      return btoa(binary);
    };
    const readFile = async (handle) => {
      let last;
      for (let attempt = 0; attempt < 8; attempt += 1) {
        try {
          return new Uint8Array(await (await handle.getFile()).arrayBuffer());
        } catch (error) {
          last = error;
          await new Promise((resolve) =>
            setTimeout(resolve, 100 * (attempt + 1)),
          );
        }
      }
      throw last;
    };
    const walk = async (dir, prefix) => {
      for await (const [name, handle] of dir.entries()) {
        const rel = prefix ? `${prefix}/${name}` : name;
        if (handle.kind === "directory") {
          await walk(handle, rel);
        } else {
          files.push({ path: rel, data: encode(await readFile(handle)) });
        }
      }
    };
    await walk(root, "");
    return files;
  });
}

/** The 32-byte data key, unwrapped in the browser that sealed the vault. */
export async function readAtRestDataKey(page) {
  return page.evaluate(
    async ({ database, binding }) => {
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open(database, 1);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const record = await new Promise((resolve, reject) => {
        const request = db
          .transaction("keys", "readonly")
          .objectStore("keys")
          .get("device");
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      db.close();
      if (!record?.wrappingKey) throw new Error("at-rest record missing");
      const plain = await crypto.subtle.decrypt(
        {
          name: "AES-GCM",
          iv: record.iv,
          additionalData: new TextEncoder().encode(binding),
        },
        record.wrappingKey,
        record.wrapped,
      );
      return [...new Uint8Array(plain)];
    },
    { database: AT_REST_DATABASE, binding: AT_REST_WRAP },
  );
}

/**
 * Writes the sealed vault and a WebKit wrapping key for the same data key,
 * then opens the app. An init script is too early: WebKit has no
 * `navigator.storage` yet.
 */
export async function restoreSealedOrigin(page, files, dataKey, appUrl) {
  const seed = new URL("__opfs_seed.html", appUrl);
  await page.goto(seed.href, { waitUntil: "domcontentloaded" });
  await page.evaluate(
    async ({ packed, keyBytes, database, binding }) => {
      const root = await navigator.storage.getDirectory();
      for (const file of packed) {
        const parts = file.path.split("/");
        let dir = root;
        for (const part of parts.slice(0, -1)) {
          dir = await dir.getDirectoryHandle(part, { create: true });
        }
        const handle = await dir.getFileHandle(parts.at(-1), { create: true });
        const writable = await handle.createWritable();
        const binary = atob(file.data);
        const bytes = new Uint8Array(binary.length);
        for (let index = 0; index < binary.length; index += 1) {
          bytes[index] = binary.charCodeAt(index);
        }
        await writable.write(bytes);
        await writable.close();
      }
      const wrappingKey = await crypto.subtle.generateKey(
        { name: "AES-GCM", length: 256 },
        false,
        ["encrypt", "decrypt"],
      );
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const wrapped = await crypto.subtle.encrypt(
        {
          name: "AES-GCM",
          iv,
          additionalData: new TextEncoder().encode(binding),
        },
        wrappingKey,
        new Uint8Array(keyBytes),
      );
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open(database, 1);
        request.onupgradeneeded = () => {
          if (!request.result.objectStoreNames.contains("keys")) {
            request.result.createObjectStore("keys", { keyPath: "id" });
          }
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      await new Promise((resolve, reject) => {
        const request = db
          .transaction("keys", "readwrite")
          .objectStore("keys")
          .put({ id: "device", wrappingKey, iv, wrapped });
        request.onsuccess = () => resolve(true);
        request.onerror = () => reject(request.error);
      });
      db.close();
    },
    {
      packed: files,
      keyBytes: dataKey,
      database: AT_REST_DATABASE,
      binding: AT_REST_WRAP,
    },
  );
  await page.goto(appUrl, { waitUntil: "domcontentloaded" });
}

/** Tours run for a person. The idle delay is the test override, in milliseconds. */
export async function installGuideHooks(context, idleMs = 400) {
  await context.addInitScript((ms) => {
    Object.defineProperty(navigator, "webdriver", { get: () => false });
    globalThis.__UNLOCK_IDLE_GUIDE_MS = ms;
  }, idleMs);
}

export async function addVaultAuthenticator(context, page) {
  const cdp = await context.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: VAULT_AUTHENTICATOR,
  });
}

export async function waitForFrontDoor(page) {
  await page
    .getByRole("button", { name: "Set up your own", exact: true })
    .waitFor(PATIENCE);
  await dismissGateOffers(page);
}

export async function openSetupPicker(page) {
  await dismissGateOffers(page);
  await page
    .getByRole("button", { name: "Set up your own", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Default", exact: true })
    .waitFor(PATIENCE);
  await dismissGateOffers(page);
}

/** Confirm a setup profile and land on the passkey seal. */
export async function chooseProfile(page, label) {
  await dismissGateOffers(page);
  await page.getByRole("button", { name: label, exact: true }).click();
  if (label === "Minimal") await confirmMinimal(page, emptyShot, emptyRecord);
  if (label === "Custom") await finishCustom(page, emptyShot, emptyRecord);
  await page
    .getByRole("heading", { level: 1, name: "Use a passkey" })
    .waitFor(PATIENCE);
}

export async function sealPasskey(page) {
  const seal = page.getByRole("button", {
    name: "Create vault with passkey",
    exact: true,
  });
  await seal.waitFor(PATIENCE);
  await seal.click();
  const sheet = page.getByRole("dialog", { name: "Save your recovery key" });
  await sheet.waitFor(PATIENCE);
  await sheet.getByRole("button", { name: "Remind me later" }).click();
  await sheet.waitFor({ state: "detached", timeout: 10_000 });
  await page
    .getByRole("button", { name: "Lock vault" })
    .locator("visible=true")
    .first()
    .waitFor(PATIENCE);
}

/**
 * On the passkey seal, Next can leave the overview and the tab step.
 * The seal itself waits until the vault exists, so Next stays blocked.
 */
export async function assertSealNextBlocked(page) {
  await startTutorial(page, "gate.unlock.passkey");
  const next = page.locator(".coach__btn--go");
  await next.click();
  await page
    .locator('.coach[data-coach-target="unlock.passkey"]')
    .waitFor({ timeout: 15_000 });
  await next.click();
  await page
    .locator('.coach[data-coach-target="unlock.seal-actions"]')
    .waitFor({ timeout: 15_000 });
  const check = (ok, message) => {
    if (!ok) throw new Error(message);
  };
  await checkTutorialNextBlocked(page, check, next, "unlock.seal-actions");
}

/** Body copy lives on `.coach__text` (and the message span inside it). */
function coachBodyHas(copy) {
  const nodes = document.querySelectorAll(".coach__text, .coach__message");
  return [...nodes].some((node) => (node.textContent ?? "").includes(copy));
}

/** The idle coach, after any tour that started on arrival has been left. */
export async function waitForIdleUnlockCoach(page) {
  await page
    .getByRole("button", { name: /Unlock/ })
    .first()
    .waitFor(PATIENCE);
  const idleCopy = "Select the button beside Unlock";
  for (let guard = 0; guard < 4; guard += 1) {
    const arrived = await page.evaluate(coachBodyHas, idleCopy);
    if (arrived) return;
    const exit = page.getByRole("button", { name: "Exit tutorial" });
    if (await exit.isVisible().catch(() => false)) {
      await exit.click();
      await page
        .locator(".coach")
        .waitFor({ state: "detached", timeout: 5_000 })
        .catch(() => {});
    } else {
      break;
    }
  }
  await page.waitForFunction(coachBodyHas, idleCopy, { timeout: 15_000 });
}
