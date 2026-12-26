/**
 * Scan-to-fill walk: open an editor, upload a synthetic image, read the
 * preview, Apply, and read the inputs. WebKit is the caller.
 *
 * Scan is approved by the recommended setup (Default), which a guest cannot
 * turn on from Settings. A minimal build does not ship the control, so that
 * profile only opens the editor.
 */

import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect } from "@playwright/test";
import { SCAN_CASES } from "../../test/scan-fill/expectations.mjs";
import { doorGuest } from "./front-door.mjs";
import "./expect-timeout.mjs";
import { waitOpen } from "./pages-journey.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));

export { SCAN_CASES };

export const FIXTURE_DIR = path.resolve(here, "../../test/scan-fill/fixtures");

export function fixtureFile(name) {
  return path.join(FIXTURE_DIR, name);
}

const SCAN_WAIT = 180_000;

function loopbackHost(hostname) {
  return hostname === "127.0.0.1" || hostname === "localhost";
}

/** Same-origin, blob, or data. Loopback is only the test server's port. */
export function allowedUrl(url, origin) {
  if (url.startsWith("blob:") || url.startsWith("data:")) return true;
  try {
    const parsed = new URL(url);
    if (parsed.origin === origin) return true;
    const server = new URL(origin);
    return (
      parsed.protocol === server.protocol &&
      loopbackHost(parsed.hostname) &&
      loopbackHost(server.hostname) &&
      parsed.port === server.port
    );
  } catch {
    return false;
  }
}

/**
 * Abort anything that is not this origin. `duringScan` collects the ones
 * that happen while a picture is being read, which fails the walk.
 */
export function installNetworkGuard(page, origin) {
  const external = [];
  let scanning = false;
  const note = (url) => {
    if (!scanning || allowedUrl(url, origin)) return;
    external.push(url);
  };
  page.on("request", (request) => note(request.url()));
  const route = async (routed) => {
    const url = routed.request().url();
    if (allowedUrl(url, origin)) {
      await routed.continue();
      return;
    }
    note(url);
    await routed.abort("blockedbyclient");
  };
  return {
    external,
    arm: async () => {
      await page.route("**/*", route);
    },
    /** True while the scan from the file input to the preview is in flight. */
    setScanning(next) {
      scanning = next;
    },
    take() {
      const seen = [...new Set(external)];
      external.length = 0;
      return seen;
    },
  };
}

async function press(touch, locator) {
  if (touch) await locator.tap();
  else await locator.click();
}

/**
 * Let a first-visit service worker claim before the guest key is in memory.
 * A missing registration is not success: two empty polls used to return, and
 * the timeout used to return as well. Wait until a controller is steady, or
 * fail so the walk does not create the key first.
 */
async function settleWorker(page) {
  const stop = Date.now() + 12_000;
  let steady = 0;
  let last = "busy";
  while (Date.now() < stop) {
    let state = "busy";
    try {
      state = await page.evaluate(async () => {
        if (!navigator.serviceWorker) return "none";
        const regs = await navigator.serviceWorker.getRegistrations();
        if (regs.length === 0) return "empty";
        if (regs.some((reg) => reg.installing || reg.waiting)) return "busy";
        if (!navigator.serviceWorker.controller) return "waiting";
        return "ready";
      });
    } catch {
      state = "busy";
    }
    last = state;
    if (state === "ready") {
      steady += 1;
      if (steady >= 2) return;
    } else {
      steady = 0;
    }
    await page.waitForTimeout(400);
  }
  throw new Error(
    `service worker did not claim the page before the guest key was created (${last})`,
  );
}

export async function openCreatePage(page, url) {
  // The door's title is the wordmark. The guest road is what this walk needs.
  const door = doorGuest(page);
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await door.waitFor({ timeout: 30_000 });
  await settleWorker(page);
  await door.waitFor({ timeout: 30_000 });
}

export async function enterGuest(page, touch) {
  const lock = page
    .getByRole("button", { name: "Lock vault" })
    .locator("visible=true");
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if ((await lock.count()) > 0) {
      await waitOpen(page);
      break;
    }
    const door = doorGuest(page);
    await door.waitFor({ timeout: 30_000 });
    await press(touch, door);
    await waitOpen(page);
  }
  const recovery = page.getByRole("dialog", { name: "Save your recovery key" });
  if (await recovery.isVisible().catch(() => false)) {
    await recovery.getByRole("button", { name: "Remind me later" }).click();
    await recovery.waitFor({ state: "detached", timeout: 10_000 });
  }
}

/** First-visit offers sit over the roads and would take the click. */
async function dismissOffers(page) {
  const dismiss = page.getByRole("button", { name: /^Dismiss offer:/ });
  for (let guard = 0; guard < 4; guard += 1) {
    const visible = await dismiss
      .first()
      .isVisible()
      .catch(() => false);
    if (!visible) break;
    await dismiss.first().click();
  }
}

/**
 * The Default plan that approves scan-to-fill is already sealed. This walk
 * does not create a vault: `verify-scan-fill` seals a passkey vault in
 * Chromium and restores it here. A fresh door has neither control, and
 * waiting on it used to look for a PIN tab vault creation no longer draws.
 */
export async function openVaultWithScan(page) {
  const lock = page
    .getByRole("button", { name: "Lock vault" })
    .locator("visible=true")
    .first();
  const unlock = page
    .getByRole("button", {
      name: "Unlock with passkey",
      exact: true,
    })
    .locator("visible=true")
    .first();
  const ready = await lock
    .or(unlock)
    .first()
    .waitFor({ timeout: 90_000 })
    .then(() => true)
    .catch(() => false);
  if (!ready) {
    throw new Error(
      "openVaultWithScan needs a restored passkey vault; it does not seal one",
    );
  }
  // The wait only settles on a visible control. Prefer the visible lock: a
  // hidden "Unlock with passkey" in the sealed door must not send an already
  // open vault down the unlock path.
  if (await lock.isVisible().catch(() => false)) return;
  await dismissOffers(page);
  const exit = page.getByRole("button", { name: "Exit tutorial", exact: true });
  if (await exit.isVisible().catch(() => false)) await exit.click();
  await unlock.click();
  await waitOpen(page);
}

export async function openEditor(page, base, scanCase) {
  await page.evaluate(
    ([root, route]) => {
      history.pushState(null, "", `${root.replace(/\/$/, "")}${route}`);
      dispatchEvent(new PopStateEvent("popstate"));
    },
    [base, scanCase.route],
  );
  // Optional fields stay off the form until they have a value, and a required
  // label carries a trailing star, so the editor itself is the ready signal.
  // A derived type is a pack the Default plan queues after unlock. The route
  // paints "Unknown item type" until that pack registers, then the form
  // replaces it. The heading is not a terminal failure.
  const editor = page.locator("form.editor");
  return await editor
    .waitFor({ state: "visible", timeout: 60_000 })
    .then(() => true)
    .catch(() => false);
}

function fieldLocator(scope, spec) {
  if (spec.selector) return scope.locator(spec.selector);
  if (spec.role) {
    return scope.getByRole(spec.role, { name: spec.name, exact: true });
  }
  // A required field's label is `${label} *`.
  return scope
    .getByLabel(spec.label, { exact: true })
    .or(scope.getByLabel(`${spec.label} *`, { exact: true }));
}

export async function expectFields(scope, specs) {
  for (const spec of specs) {
    await expect(fieldLocator(scope, spec)).toHaveValue(spec.value);
  }
}

async function scanFailure(page, scanCase, seen) {
  const notice = await page
    .locator(".statusline, [role='status']")
    .allInnerTexts()
    .catch(() => []);
  const hosts = seen.length ? `\nexternal: ${seen.join("\n")}` : "";
  const text = notice
    .map((line) => line.trim())
    .filter(Boolean)
    .join(" | ");
  throw new Error(
    `${scanCase.kind}: scanned fields did not open${text ? ` (${text})` : ""}${hosts}`,
  );
}

/**
 * Tap Scan, upload the fixture, and return the preview dialog.
 * `guard.setScanning` brackets the read so an outside host fails the walk.
 */
export async function uploadScan(page, scanCase, touch, guard, hooks) {
  const button = page.getByRole("button", { name: "Scan", exact: true });
  await button.waitFor({ timeout: 20_000 });
  await expect(button).toBeEnabled();
  const input = page
    .locator(".scan-fill")
    .filter({ has: button })
    .locator('input[type="file"]');
  const chooser = page
    .waitForEvent("filechooser", { timeout: 4_000 })
    .catch(() => null);
  guard?.setScanning(true);
  try {
    await press(touch, button);
    const chosen = await chooser;
    if (chosen) await chosen.setFiles(fixtureFile(scanCase.fixture));
    else await input.setInputFiles(fixtureFile(scanCase.fixture));
    if (hooks?.afterUpload) await hooks.afterUpload();
    const dialog = page.getByRole("dialog", { name: "Scanned fields" });
    const opened = await dialog
      .waitFor({ timeout: SCAN_WAIT })
      .then(() => true)
      .catch(() => false);
    const seen = guard?.take() ?? [];
    if (!opened) await scanFailure(page, scanCase, seen);
    if (seen.length > 0) {
      throw new Error(
        `${scanCase.kind}: external host during scan:\n${seen.join("\n")}`,
      );
    }
    return dialog;
  } finally {
    guard?.setScanning(false);
  }
}

export async function applyScan(_page, dialog, touch) {
  await press(
    touch,
    dialog.getByRole("button", { name: "Apply", exact: true }),
  );
  await dialog.waitFor({ state: "detached", timeout: 15_000 });
}

/** Preview, Apply, and the editor inputs for one fixture. */
export async function scanAndCheck(page, scanCase, touch, guard) {
  const dialog = await uploadScan(page, scanCase, touch, guard);
  await expectFields(dialog, scanCase.preview);
  await applyScan(page, dialog, touch);
  await expectFields(page, scanCase.applied);
}
