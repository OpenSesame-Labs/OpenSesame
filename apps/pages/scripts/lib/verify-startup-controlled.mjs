import assert from "node:assert/strict";

/**
 * The worker is still filling its staging cache after it claims the page, and
 * would take the failure meant for the page or put the module back. One cached
 * module is not a finished fill, so wait until nothing more arrives.
 */
async function cacheFilled(page, dependencyPath) {
  await page.waitForFunction(
    async (path) => {
      const names = await caches.keys();
      if (names.some((name) => name.endsWith(":staging"))) return false;
      for (const name of names) {
        const requests = await (await caches.open(name)).keys();
        if (requests.some((r) => new URL(r.url).pathname === path)) return true;
      }
      return false;
    },
    dependencyPath,
    { timeout: 60_000, polling: 250 },
  );
  let kept = -1;
  const until = Date.now() + 60_000;
  for (let still = 0; still < 4; ) {
    assert.ok(Date.now() < until, "the worker finishes filling its cache");
    const now = await page.evaluate(async () => {
      let count = 0;
      for (const name of await caches.keys())
        count += (await (await caches.open(name)).keys()).length;
      return count;
    });
    still = now === kept ? still + 1 : 0;
    kept = now;
    await page.waitForTimeout(500);
  }
}

async function dropCached(page, dependencyPath) {
  await page.evaluate(async (path) => {
    for (const name of await caches.keys()) {
      const cache = await caches.open(name);
      for (const request of await cache.keys())
        if (new URL(request.url).pathname === path) await cache.delete(request);
    }
  }, dependencyPath);
}

/** A returning device may already be controlled by the installed worker. */
export async function verifyControlledStartup(browser, href, dependencyPath) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  try {
    await context.addInitScript(() => {
      const key = "__startup_worker_navigation_check";
      sessionStorage.setItem(
        key,
        String(Number(sessionStorage.getItem(key)) + 1),
      );
    });
    const page = await context.newPage();
    const create = page.getByRole("button", {
      name: "Create my vault",
      exact: true,
    });
    await page.goto(href, { waitUntil: "commit" });
    await create.waitFor({ timeout: 30_000 });
    // The first controller claims this page without reloading it (ADR 0231).
    await page.waitForFunction(
      () => Boolean(navigator.serviceWorker?.controller),
      null,
      { timeout: 30_000 },
    );
    await create.waitFor({ timeout: 30_000 });
    await cacheFilled(page, dependencyPath);
    const navigations = () =>
      page.evaluate(() =>
        Number(sessionStorage.getItem("__startup_worker_navigation_check")),
      );
    // The page asks for a module twice, as a preload and as an import, and
    // the worker may ask as well. So it fails for the whole of the first load,
    // not once: failing only the preload starts the app with no recovery.
    let loads = 0;
    let failed = 0;
    page.on("framenavigated", (frame) => {
      if (frame === page.mainFrame()) loads += 1;
    });
    await context.route(`**${dependencyPath}`, (route) => {
      if (loads >= 2) return route.continue();
      failed += 1;
      return route.fulfill({ status: 503 });
    });
    let initial = 0;
    // A late fill puts the module back after it is dropped: nothing is fetched,
    // so nothing fails. Drop it again.
    for (let attempt = 0; attempt < 5 && failed === 0; attempt += 1) {
      await dropCached(page, dependencyPath);
      initial = await navigations();
      loads = 0;
      await page.reload({ waitUntil: "commit" });
      await create.waitFor({ timeout: 30_000 });
    }
    assert.ok(failed > 0, "the module failed on the first load");
    await create.waitFor({ timeout: 30_000 });
    assert.equal(
      await navigations(),
      initial + 2,
      "a controlled page retries the failed module with one more load",
    );
    console.log(
      "PASS: a worker-controlled phone recovers from a failed eager module",
    );
  } finally {
    await context.close();
  }
}
