#!/usr/bin/env node
/**
 * iPhone add-row stability (#3125).
 *
 * WebKit with the iPhone 13 device profile. For each install walk
 * (minimal-local, default, custom, full) the script builds Pages the same
 * way `buildDist` does, opens the account editor, and taps each add key:
 * address, login method, notes, and custom fields. The anchor is sampled
 * in the tap's pointer or touch event, before `tap()` resolves, and then
 * for the following animation frames. The notes label is created by that
 * tap, so those samples start once the row is mounted. Screenshots run
 * after that read, so a one-frame jump cannot settle during a screenshot
 * before the first sample.
 *
 * The anchor may not move more than STABLE_PX (4) on y or height. A larger
 * jump is the iOS zoom, a row that grows under the caret, or a focus scroll
 * fighting a second scroll.
 *
 * `default` and `custom` are both the stock build (no capability fixture).
 * The second of those reuses the dist the first one produced.
 *
 * Screenshots land in `/opt/cursor/artifacts/ios-add-row/<profile>/`:
 * `<action>-before.png` and `<action>-after.png` are taken after the
 * samples. `<action>-frames.json` is the per-frame boxes.
 *
 *   npm run verify:ios-editor-add-row -w @opensesame/pages
 *
 * `VERIFY_SKIP_BUILD=1` reuses `dist-profiles/ios-add-row-<key>/`.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { devices, webkit } from "@playwright/test";
import { doorGuest } from "./lib/front-door.mjs";
import { accountTypeOn } from "./lib/pages-journey.mjs";
import { serveLoopbackDist } from "./lib/static-origin-harness.mjs";
import {
  appPaths,
  buildDist,
  resolveWalks,
} from "./lib/verification-checklist-profiles.mjs";

/** Largest y or height change allowed across the sampled frames. */
const STABLE_PX = 4;
/** Animation frames read after each tap. The gate needs at least five. */
const FRAME_COUNT = 6;
const BASE = "/OpenSesame/";
const ARTIFACTS = "/opt/cursor/artifacts/ios-add-row";

const ACTIONS = [
  {
    name: "website",
    button: "Add address",
    group: "Websites",
  },
  {
    name: "login-method-plus",
    button: "Add login method",
    group: "Login methods",
  },
  {
    name: "login-method",
    button: "Token",
    group: "Login methods",
  },
  {
    name: "notes",
    button: "Add notes",
    notes: true,
  },
  {
    name: "custom-field",
    button: "Add custom field",
    group: "Custom fields",
  },
  {
    name: "custom-field-plus",
    button: "Add field",
    group: "Custom fields",
  },
];

function distKey(walk) {
  return walk.capabilityProfile ? walk.buildKey : "stock";
}

function span(values) {
  if (values.length < 5) {
    return { count: values.length, delta: Number.POSITIVE_INFINITY };
  }
  const min = Math.min(...values);
  const max = Math.max(...values);
  return { count: values.length, delta: max - min, min, max };
}

function judge(samples, key) {
  const values = [];
  for (const sample of samples) {
    const box = sample[key];
    if (!box) continue;
    values.push(box);
  }
  return {
    y: span(values.map((box) => box.y)),
    height: span(values.map((box) => box.height)),
  };
}

function stable(axis) {
  return axis.count >= 5 && axis.delta <= STABLE_PX;
}

async function dismissOffers(page) {
  const dismiss = page.getByRole("button", { name: /^Dismiss offer:/ });
  for (let guard = 0; guard < 4; guard += 1) {
    const visible = await dismiss
      .first()
      .isVisible()
      .catch(() => false);
    if (!visible) return;
    await dismiss.first().tap();
  }
}

async function openAccountRoute(page) {
  await page.evaluate((route) => {
    history.pushState(null, "", route);
    dispatchEvent(new PopStateEvent("popstate"));
  }, `${BASE}vault/new/account`);
}

async function ensureAccountEditor(page) {
  await openAccountRoute(page);
  const username = page.getByLabel("Username / ID", { exact: true });
  const unknown = page.getByRole("heading", { name: "Unknown item type" });
  await username.or(unknown).first().waitFor({ timeout: 20_000 });
  if (await unknown.isVisible().catch(() => false)) {
    await accountTypeOn(page);
    await openAccountRoute(page);
    await username.waitFor({ timeout: 20_000 });
  }
  await page.waitForFunction(() => {
    const detail = document.querySelector(".detail");
    if (!detail) return false;
    const running = detail.getAnimations?.() ?? [];
    return running.every((animation) => animation.playState === "finished");
  });
}

/** Put the add key high enough that the new row fits without a scroll. */
async function park(locator) {
  await locator.evaluate((node) => {
    const scroller = node.closest(".vault__detail");
    if (!(scroller instanceof HTMLElement)) return;
    const box = node.getBoundingClientRect();
    scroller.scrollTop += box.top - 120;
  });
  await locator.page().evaluate(
    () =>
      new Promise((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      }),
  );
}

/**
 * Read the anchor at the tap, then on the frames after it.
 *
 * Listeners are installed before `tap()` is awaited. The first box is taken
 * synchronously in the pointerdown or touchstart handler, which runs before
 * that promise resolves and before any screenshot. Later boxes are animation
 * frames. A jump that lasts one frame is in the set. Notes have no label
 * until the row mounts, so that series waits for `label[for=notes]` and does
 * not record the missing box.
 */
async function sampleAcrossTap(page, button, action) {
  await page.evaluate(
    ({ group, notes, frames }) => {
      const boxOf = (node) => {
        if (!(node instanceof Element)) return null;
        const box = node.getBoundingClientRect();
        return { x: box.x, y: box.y, width: box.width, height: box.height };
      };
      const notesLabel = () => document.querySelector('label[for="notes"]');
      const anchorOf = () => {
        if (notes) return notesLabel();
        return [...document.querySelectorAll(".editor__grouplabel")].find(
          (node) => (node.textContent ?? "").includes(group),
        );
      };
      const notesReady = () => {
        const label = notesLabel();
        if (!(label instanceof Element)) return false;
        const box = label.getBoundingClientRect();
        return box.width > 0 && box.height > 0;
      };
      const read = () => {
        const focused = document.activeElement;
        return {
          anchor: boxOf(anchorOf() ?? null),
          focus: boxOf(focused),
          focusLabel:
            focused instanceof HTMLElement
              ? (focused.getAttribute("aria-label") ?? focused.id)
              : null,
        };
      };
      if (window.__iosAnchorStop) window.__iosAnchorStop();
      const samples = [];
      let started = false;
      let held = 0;
      const pump = () => {
        // Do not sample the notes label before the row exists. A null box
        // would drop the frame count below the gate.
        if (notes && !notesReady() && held < 30) {
          held += 1;
          requestAnimationFrame(pump);
          return;
        }
        samples.push(read());
        window.__iosAnchorSamples = samples.slice();
        if (samples.length < frames) requestAnimationFrame(pump);
        else window.__iosAnchorStop?.();
      };
      const onTap = () => {
        if (started) return;
        started = true;
        window.__iosAnchorStarted = true;
        pump();
      };
      document.addEventListener("pointerdown", onTap, true);
      document.addEventListener("touchstart", onTap, true);
      window.__iosAnchorStop = () => {
        document.removeEventListener("pointerdown", onTap, true);
        document.removeEventListener("touchstart", onTap, true);
      };
      window.__iosAnchorStart = onTap;
      window.__iosAnchorStarted = false;
      window.__iosAnchorSamples = undefined;
    },
    {
      group: action.group ?? "",
      notes: Boolean(action.notes),
      frames: FRAME_COUNT,
    },
  );
  try {
    await button.tap();
  } catch (error) {
    await page.evaluate(() => window.__iosAnchorStart?.()).catch(() => {});
    throw error;
  }
  // A tap that never reaches the page as pointer or touch still has to
  // finish the read. Those frames start at tap resolution, not after a shot.
  await page.evaluate(() => {
    if (!window.__iosAnchorStarted) window.__iosAnchorStart?.();
  });
  await page.waitForFunction(
    (frames) => (window.__iosAnchorSamples?.length ?? 0) >= frames,
    FRAME_COUNT,
  );
  return page.evaluate(() => window.__iosAnchorSamples);
}

async function fieldSizes(page) {
  return page.evaluate(() => {
    const meta =
      document
        .querySelector('meta[name="viewport"]')
        ?.getAttribute("content") ?? "";
    const fields = [
      ...document.querySelectorAll(
        ".editor input, .editor select, .editor textarea",
      ),
    ].filter((node) => {
      if (!(node instanceof HTMLElement)) return false;
      if (node.classList.contains("editor__name")) return false;
      if (
        node instanceof HTMLInputElement &&
        ["checkbox", "radio", "range", "hidden"].includes(node.type)
      ) {
        return false;
      }
      const box = node.getBoundingClientRect();
      return box.width > 0 && box.height > 0;
    });
    return {
      meta,
      coarse: window.matchMedia("(pointer: coarse)").matches,
      narrow: window.matchMedia("(max-width: 900px)").matches,
      fields: fields.map((node) => ({
        label:
          node.getAttribute("aria-label") ??
          node.getAttribute("id") ??
          node.tagName,
        px: Number.parseFloat(getComputedStyle(node).fontSize),
      })),
    };
  });
}

async function runActions(page, dir) {
  const failures = [];
  const report = [];
  const sizes = await fieldSizes(page);
  writeFileSync(
    path.join(dir, "field-sizes.json"),
    `${JSON.stringify(sizes, null, 2)}\n`,
  );
  const zoomLocked =
    /user-scalable\s*=\s*no|maximum-scale\s*=\s*1(?:\D|$)/i.test(sizes.meta);
  if (zoomLocked) {
    failures.push(`viewport locks zoom: ${sizes.meta}`);
  }
  if (!sizes.narrow) {
    failures.push("iPhone viewport did not match max-width: 900px");
  }
  const small = sizes.fields.filter((field) => field.px < 16);
  if (small.length > 0) {
    failures.push(
      `editor fields under 16px: ${small.map((field) => `${field.label}=${field.px}`).join(", ")}`,
    );
  }
  await page.screenshot({ path: path.join(dir, "editor-before.png") });

  for (const action of ACTIONS) {
    const button = page.getByRole("button", {
      name: action.button,
      exact: true,
    });
    await button.waitFor({ timeout: 15_000 });
    await park(button);
    const before = path.join(dir, `${action.name}-before.png`);
    const after = path.join(dir, `${action.name}-after.png`);
    const samples = await sampleAcrossTap(page, button, action);
    await page.screenshot({ path: before });
    await page.screenshot({ path: after });
    const anchor = judge(samples, "anchor");
    const focus = judge(samples, "focus");
    const entry = {
      action: action.name,
      stablePx: STABLE_PX,
      frames: FRAME_COUNT,
      anchor,
      focus,
      samples,
    };
    report.push(entry);
    writeFileSync(
      path.join(dir, `${action.name}-frames.json`),
      `${JSON.stringify(entry, null, 2)}\n`,
    );
    const anchorOk = stable(anchor.y) && stable(anchor.height);
    if (!anchorOk) {
      failures.push(
        `${action.name}: anchor moved y=${anchor.y.delta}px height=${anchor.height.delta}px (limit ${STABLE_PX}px, samples ${anchor.y.count})`,
      );
    }
    console.log(
      `${anchorOk ? "PASS" : "FAIL"} ${action.name} anchor yΔ=${Number.isFinite(anchor.y.delta) ? anchor.y.delta.toFixed(2) : "n/a"} hΔ=${Number.isFinite(anchor.height.delta) ? anchor.height.delta.toFixed(2) : "n/a"} focus=${samples.at(-1)?.focusLabel ?? "none"}`,
    );
  }
  writeFileSync(
    path.join(dir, "report.json"),
    `${JSON.stringify({ failures, report }, null, 2)}\n`,
  );
  return failures;
}

async function walkProfile(walk, dist) {
  const dir = path.join(ARTIFACTS, walk.name);
  mkdirSync(dir, { recursive: true });
  const server = await serveLoopbackDist({
    dist,
    base: BASE,
    host: "127.0.0.1",
  });
  // Ephemeral WebKit contexts are private-browsing storage: OPFS rejects
  // getDirectory and the app stays on the boot screen. A persistent profile
  // is the same store Safari uses outside a private window.
  const profileDir = mkdtempSync(path.join(tmpdir(), "ios-add-row-"));
  const iphone = { ...devices["iPhone 13"] };
  delete iphone.defaultBrowserType;
  let context;
  let page;
  let walkError;
  try {
    context = await webkit.launchPersistentContext(profileDir, {
      headless: true,
      ...iphone,
      serviceWorkers: "block",
    });
    page = await context.newPage();
    page.setDefaultTimeout(20_000);
    await page.goto(server.href, { waitUntil: "domcontentloaded" });
    await dismissOffers(page);
    await doorGuest(page).tap();
    await page.locator(".vault").first().waitFor({ timeout: 30_000 });
    await dismissOffers(page);
    await ensureAccountEditor(page);
    const failures = await runActions(page, dir);
    if (failures.length > 0) {
      await page.screenshot({ path: path.join(dir, "error.png") });
      throw new Error(`${walk.name}:\n${failures.join("\n")}`);
    }
    console.log(`[ios-add-row] ${walk.name} stable within ${STABLE_PX}px`);
  } catch (error) {
    walkError = error;
    await page
      ?.screenshot({ path: path.join(dir, "error.png") })
      ?.catch(() => {});
  } finally {
    // Close the context before removing its profile. A locked directory
    // makes rmSync throw; that must not replace a walk failure, and a
    // close failure must still surface when the walk itself succeeded.
    let closeError;
    try {
      await context?.close();
    } catch (error) {
      closeError = error;
    }
    try {
      await server.close();
    } catch (error) {
      closeError ??= error;
    }
    let removeError;
    try {
      rmSync(profileDir, { recursive: true, force: true });
    } catch (error) {
      removeError = error;
    }
    if (walkError) throw walkError;
    if (closeError) throw closeError;
    if (removeError) throw removeError;
  }
}

const { appRoot, scriptsDir, profilesDir } = appPaths();
const walks = resolveWalks(profilesDir);
const built = new Set();
for (const walk of walks) {
  const key = distKey(walk);
  const outDir = path.join(appRoot, "dist-profiles", `ios-add-row-${key}`);
  const reuse = built.has(key);
  const skipWas = process.env.VERIFY_SKIP_BUILD;
  if (reuse) process.env.VERIFY_SKIP_BUILD = "1";
  try {
    console.log(
      `\n[ios-add-row] ${walk.name} build=${key}${reuse ? " (reuse)" : ""}`,
    );
    buildDist({
      appRoot,
      scriptsDir,
      outDir,
      capabilityProfile: walk.capabilityProfile,
    });
  } finally {
    if (reuse) {
      if (skipWas === undefined) delete process.env.VERIFY_SKIP_BUILD;
      else process.env.VERIFY_SKIP_BUILD = skipWas;
    }
  }
  built.add(key);
  await walkProfile(walk, outDir);
}

console.log(
  `\n[ios-add-row] ${walks.map((walk) => walk.name).join(", ")} passed (anchor movement ≤ ${STABLE_PX}px).`,
);
