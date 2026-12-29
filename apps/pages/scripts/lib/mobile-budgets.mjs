import assert from "node:assert/strict";
import { devices } from "playwright-core";
import { equipPasskey, remindMeLater } from "./front-door.mjs";

import { enableCapability } from "./pages-journey.mjs";

// Keep goals visible even while the current runner still needs headroom.
// Each tuple is [target, blocking regression limit] in ms, except requests.
export const mobileBudgets = {
  cold: [500, 3000],
  requests: [15, 55],
  reload4x: [250, 2500],
  unlock: [400, 3000],
  unlock4x: [1500, 9000],
  navigation: [50, 300],
  navigationP90: [100, 800],
  connections: [150, 650],
  firstRoute: [1500, 2500],
};

export function checkMobileBudget(name, value, strict = false) {
  const [goal, ceiling] = mobileBudgets[name];
  const limit = strict ? goal : ceiling;
  assert.ok(
    Number.isFinite(value) && value > 0,
    `Missing mobile metric: ${name}`,
  );
  console.log(`Mobile ${name} = ${value}, goal ${goal}, limit ${limit}`);
  assert.ok(value <= limit, `Mobile ${name} over budget (${value} > ${limit})`);
}

export function percentile(samples, fraction) {
  return [...samples].sort((a, b) => a - b)[
    Math.ceil(samples.length * fraction) - 1
  ];
}

async function unlock(page, cdp, rate) {
  await cdp.send("Emulation.setCPUThrottlingRate", { rate });
  await page.reload({ waitUntil: "commit" });
  const key = page.getByRole("button", {
    name: "Unlock with passkey",
    exact: true,
  });
  await page.waitForFunction(
    () =>
      document
        .querySelector(
          '.unlock button[aria-label="Unlock with passkey"]:enabled',
        )
        ?.getClientRects().length,
  );
  const reload = await page.evaluate(() => performance.now());
  await key.evaluate((button) => {
    button.addEventListener("click", () => performance.mark("unlock-start"), {
      once: true,
    });
  });
  await key.tap();
  await page.waitForFunction(
    () =>
      document.querySelector(".app .vault") &&
      !document.querySelector(".unlock"),
  );
  const elapsed = await page.evaluate(
    () => performance.measure("unlock", "unlock-start").duration,
  );
  return { reload, elapsed };
}

const routeContent = {
  connections: "Add a connection",
  settings: "Guided tours",
  "settings/features": "Guests",
  "settings/integrations": ".capsections#settings-integrations",
  access: "Grants",
  identity: "Applications",
  activity: "Activity",
  vault: ".vault[data-pane=tree]",
  "vault/health": "Password health",
  "settings/security": "Unlock methods",
  "settings/item-types": ".itype-panel",
};

async function navigate(page, href, route) {
  const marker = routeContent[route];
  assert.ok(marker, `Missing content marker for ${route}`);
  return page.evaluate(
    async ([destination, expected]) => {
      const frame = () =>
        new Promise((resolve) => requestAnimationFrame(resolve));
      const start = performance.now();
      const shell = document.querySelector(".app");
      const old = document.querySelector(".main")?.innerText;
      history.pushState(
        { idx: (history.state?.idx ?? 0) + 1, key: String(start) },
        "",
        destination,
      );
      dispatchEvent(new PopStateEvent("popstate", { state: history.state }));
      const loaded = (text) =>
        text &&
        (expected.startsWith(".")
          ? document.querySelector(expected)
          : text.includes(expected)) &&
        !text.includes("This page is off") &&
        text !== old &&
        !document.querySelector(".vault-skeleton__content");
      let ready = 0;
      while (performance.now() - start < 8000) {
        await frame();
        const text = document.querySelector(".main")?.innerText.trim();
        if (!shell?.isConnected || document.querySelector(".missing-part"))
          throw new Error("Mobile shell lost");
        ready = loaded(text) ? ready + 1 : 0;
        if (ready === 2 && location.href === destination)
          return performance.now() - start;
      }
      throw new Error(`Route did not settle: ${destination}`);
    },
    [new URL(route, href).href, marker],
  );
}

async function measureRoutes(page, href) {
  // Match the production sweep. A fresh view can still be committing
  // follow-up renders after its first two content frames.
  const firstVisits = new Map();
  const samples = [];
  const connections = [];
  for (let i = 0; i < 5; i++) {
    for (const route of [
      "connections",
      "settings",
      "settings/features",
      "settings/integrations",
      "access",
      "identity",
      "activity",
      "vault",
      "vault/health",
      "settings/security",
      "settings/item-types",
      "vault",
    ]) {
      await page.waitForTimeout(300);
      const ms = await navigate(page, href, route);
      console.log(`Mobile visit ${route} ${Math.ceil(ms)} ms`);
      if (!firstVisits.has(route)) firstVisits.set(route, ms);
      samples.push(ms);
      if (route === "connections") connections.push(ms);
    }
  }
  return {
    firstRoute: Math.max(...firstVisits.values()),
    navigation: percentile(samples, 0.5),
    navigationP90: percentile(samples, 0.9),
    connections: percentile(connections, 0.5),
  };
}

export async function verifyMobileBudgets(browser, href) {
  const context = await browser.newContext({
    ...devices["Pixel 7"],
    viewport: { width: 390, height: 844 },
  });
  try {
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.addInitScript(() => {
      navigator.serviceWorker.addEventListener("message", (event) => {
        if (event.data?.type === "OFFLINE_READY") window.offlineReady = true;
      });
    });
    let requests = 0;
    context.on("request", () => requests++);
    await page.goto(href, { waitUntil: "commit" });
    const create = page.getByRole("button", {
      name: "Create my vault",
      exact: true,
    });
    await create.waitFor();
    assert.ok(await create.isEnabled());
    const cold = await page.evaluate(() => performance.now());
    const count = requests;
    await equipPasskey(page);
    await create.tap();
    await remindMeLater(page);
    await page.waitForFunction(
      () => window.offlineReady && document.querySelector(".vault"),
      null,
      { timeout: 60000 },
    );
    const trials = [];
    for (const rate of [1, 4, 1, 4, 1, 4])
      trials.push({ rate, ...(await unlock(page, cdp, rate)) });
    // The service worker may have staged this route, but the current page
    // should not evaluate the provider forms before a Connections visit.
    assert.equal(
      await page.evaluate(() =>
        performance
          .getEntriesByType("resource")
          .some((entry) => /\/ConnectionsSection-[^/]+\.js$/.test(entry.name)),
      ),
      false,
      "Connections route loaded during unlock",
    );
    const slow = trials.filter((t) => t.rate === 4);
    const fast = trials.filter((t) => t.rate === 1);
    await navigate(page, href, "settings/features");
    for (const title of [
      "External connectors",
      "Access authority",
      "Browser-local IAM",
    ])
      await enableCapability(page, title);
    const routes = await measureRoutes(page, href);
    assert.deepEqual(errors, []);
    const metrics = {
      cold,
      requests: count,
      reload4x: percentile(
        slow.map((t) => t.reload),
        0.5,
      ),
      unlock: percentile(
        fast.map((t) => t.elapsed),
        0.5,
      ),
      unlock4x: percentile(
        slow.map((t) => t.elapsed),
        0.5,
      ),
      ...routes,
    };
    for (const [name, value] of Object.entries(metrics))
      checkMobileBudget(
        name,
        Math.ceil(value),
        process.env.STRICT_MOBILE_BUDGETS === "1",
      );
  } finally {
    await context.close();
  }
}
