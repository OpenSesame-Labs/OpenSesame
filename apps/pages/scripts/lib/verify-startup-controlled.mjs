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
  for (let still = 0; still < 4; ) {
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
    let requests = 0;
    await context.route(`**${dependencyPath}`, (route) => {
      requests += 1;
      return requests === 1 ? route.fulfill({ status: 503 }) : route.continue();
    });
    // On a busy machine the fill may only be starting here, and puts the module
    // back after it is dropped: nothing is fetched, nothing fails. Drop it again.
    for (let attempt = 0; attempt < 5 && requests === 0; attempt += 1) {
      await page.evaluate(async (path) => {
        for (const name of await caches.keys()) {
          const cache = await caches.open(name);
          for (const request of await cache.keys()) {
            if (new URL(request.url).pathname === path)
              await cache.delete(request);
          }
        }
      }, dependencyPath);
      const initial = await navigations();
      await page.reload({ waitUntil: "commit" });
      await create.waitFor({ timeout: 30_000 });
      // The page may be drawn already while its one recovery load is on its way.
      if (requests > 0)
        await page
          .waitForFunction(
            (least) =>
              Number(
                sessionStorage.getItem("__startup_worker_navigation_check"),
              ) >= least,
            initial + 2,
            { timeout: 30_000, polling: 100 },
          )
          .catch(() =>
            assert.fail("the failed module reloads the page once more"),
          );
    }
    await create.waitFor({ timeout: 30_000 });
    assert.equal(
      requests,
      2,
      "a controlled page retries the failed dependency",
    );
    console.log(
      "PASS: a worker-controlled phone recovers from a failed eager module",
    );
  } finally {
    await context.close();
  }
}
