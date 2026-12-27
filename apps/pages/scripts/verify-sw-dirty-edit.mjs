// A service-worker release must not wipe an edit in progress (P8-6 / F7).
//
//   VITE_BASE=/OpenSesame/ npm exec -- turbo run build --filter=@opensesame/pages
//   PLAYWRIGHT_CHROMIUM=/opt/pw-browsers/chromium npm run verify:sw-dirty-edit -w @opensesame/pages
//
// The walk starts from a load born under the worker, as a returning visit is.
// Then a guest opens a new item, the built sw.js shell revision changes, and
// the page says the update is waiting instead of reloading. Leaving the edit
// changes nothing: a reload would erase a guest's vault. Locking lets it land. Offline is a status mark, not a statusline glyph.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import { doorGuest } from "./lib/front-door.mjs";
import { waitOpen } from "./lib/pages-journey.mjs";
import {
  serve as serveDist,
  trackControlledBirth,
  until,
  untilBornControlled,
} from "./lib/push-worker-harness.mjs";
import { bumpShellRevision } from "./lib/sw-revision.mjs";

const dist = path.resolve(import.meta.dirname, "../dist");
const base = process.env.VITE_BASE ?? "/OpenSesame/";
const out = path.resolve(
  import.meta.dirname,
  "../../../artifacts/sw-dirty-edit",
);
const UPDATE_READY = "Update ready — installs when you lock the vault";

if (!fs.existsSync(path.join(dist, "index.html"))) {
  console.error(`no build at ${dist} — run the pages build first`);
  process.exit(2);
}
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

/** @type {string | null} */
let swOverride = null;
const server = await serveDist(dist, base, null, {
  serviceWorker: (body) => swOverride ?? body,
});
const origin = `http://127.0.0.1:${server.address().port}`;
const scope = `${origin}${base}`;
const browser = await chromium.launch({
  executablePath: process.env.PLAYWRIGHT_CHROMIUM || undefined,
  headless: true,
});

const failures = [];
const check = (condition, what) => {
  console.log(condition ? "PASS" : "FAIL", what);
  if (!condition) failures.push(what);
};

/**
 * Settings is fetched when it is first opened. With no worker to answer for
 * the network, its file is missing: the open vault must stay, the page must
 * say so where Settings belongs, and one press must bring it.
 */
async function missingPartWaits(browser) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    serviceWorkers: "block",
  });
  const page = await context.newPage();
  await page.goto(scope, { waitUntil: "domcontentloaded" });
  await doorGuest(page).click();
  await waitOpen(page);
  const before = await page.evaluate(() => performance.timeOrigin);
  await page.route("**/assets/Settings*.js", (route) => route.abort());
  await page.evaluate((to) => {
    history.pushState(null, "", to);
    dispatchEvent(new PopStateEvent("popstate"));
  }, `${base}settings/security`);
  const again = page
    .locator(".main")
    .getByRole("button", { name: "Try again" });
  await again.waitFor({ timeout: 15_000 });
  await page.screenshot({ path: path.join(out, "missing-part.png") });
  await page.unroute("**/assets/Settings*.js");
  await again.click();
  await page
    .getByRole("heading", { name: "Unlock methods" })
    .first()
    .waitFor({ timeout: 15_000 });
  check(true, "a part that did not load arrives when asked for again");
  check(
    (await page.evaluate(() => performance.timeOrigin)) === before,
    "a missing part leaves the guest's vault open",
  );
  await context.close();
}

let exit = 0;
try {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    serviceWorkers: "allow",
  });
  await trackControlledBirth(context);
  const page = await context.newPage();
  page.on("pageerror", (error) => {
    failures.push(`page error: ${error?.message ?? error}`);
  });
  const timeOrigin = () => page.evaluate(() => performance.timeOrigin);

  await page.goto(scope, { waitUntil: "domcontentloaded" });
  await untilBornControlled(page);
  await doorGuest(page).click();
  await waitOpen(page);

  await context.setOffline(true);
  const offline = page
    .getByRole("img", { name: "Offline" })
    .locator("visible=true");
  await offline.waitFor({ timeout: 10_000 });
  check(await offline.count(), "offline is a visible status mark");
  await context.setOffline(false);
  await offline.waitFor({ state: "hidden", timeout: 10_000 });

  await missingPartWaits(browser);

  await page.getByRole("link", { name: "New item", exact: true }).click();
  const name = page.getByRole("textbox", { name: "Name", exact: true });
  await name.fill("Dirty draft");
  await page.evaluate(
    () =>
      new Promise((resolve) => {
        requestAnimationFrame(() =>
          requestAnimationFrame(() => resolve(undefined)),
        );
      }),
  );

  const built = fs.readFileSync(path.join(dist, "sw.js"));
  const bumped = bumpShellRevision(built);
  assert.notEqual(bumped.to, bumped.from);
  swOverride = bumped.source;
  const originWhileEditing = await timeOrigin();

  await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration();
    if (!registration) throw new Error("no service worker registration");
    await registration.update();
  });

  const ready = page
    .getByRole("img", { name: UPDATE_READY })
    .locator("visible=true");
  await ready.waitFor({ timeout: 30_000 });
  check(
    (await timeOrigin()) === originWhileEditing,
    "a dirty edit holds the release reload",
  );

  await page
    .getByRole("link", { name: "Cancel", exact: true })
    .locator("visible=true")
    .click();
  await page
    .getByRole("link", { name: "New item", exact: true })
    .waitFor({ timeout: 10_000 });
  await page.waitForTimeout(2_500);
  check(
    (await timeOrigin()) === originWhileEditing,
    "leaving the edit keeps the guest's vault open",
  );
  check(await ready.count(), "the update is still said to be waiting");

  await page
    .getByRole("button", { name: "Lock vault", exact: true })
    .locator("visible=true")
    .first()
    .click();
  await until(
    timeOrigin,
    (next) => next !== originWhileEditing,
    "locking the vault lets the waiting release land",
    20_000,
  );
  check(true, "locking the vault lets the waiting release land");
} catch (error) {
  exit = 1;
  console.error(error);
  failures.push(error instanceof Error ? error.message : String(error));
  const pages = browser.contexts().flatMap((context) => context.pages());
  const shot = pages[0];
  if (shot) {
    await shot
      .screenshot({ path: path.join(out, "failure.png"), fullPage: true })
      .catch(() => undefined);
  }
} finally {
  fs.writeFileSync(
    path.join(out, "result.json"),
    JSON.stringify(
      { ok: failures.length === 0 && exit === 0, failures },
      null,
      2,
    ),
  );
  await browser.close();
  await new Promise((resolve) => server.close(resolve));
}

if (failures.length > 0) {
  console.error(failures.join("\n"));
  exit = 1;
}
process.exit(exit);
