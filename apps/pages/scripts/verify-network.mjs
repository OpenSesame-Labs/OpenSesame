// Run after building Pages with VITE_BASE=/OpenSesame/.
// Count requests received by the server, including the worker's own reads.
// A browser request served entirely by the worker costs no network traffic.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { verifyMobileBudgets } from "./lib/mobile-budgets.mjs";
import {
  checkBudget,
  monitorTransport,
  transfers,
} from "./lib/network-budgets.mjs";
import { probeTransports } from "./lib/network-probes.mjs";
import {
  enableCapability,
  lockVault,
  openSection,
  openSettingsCategory,
  sealLocalOnly,
  unlockWithPasskey,
} from "./lib/pages-journey.mjs";
import { serveLoopbackDist } from "./lib/static-origin-harness.mjs";

const base = process.env.VITE_BASE ?? "/OpenSesame/";
const dist =
  process.env.PAGES_VERIFY_DIST ??
  fileURLToPath(new URL("../dist/", import.meta.url));
// Only content-addressed Vite assets can be immutable. A missing asset
// must never fall through to a cacheable copy of the SPA shell.
const deployment = JSON.parse(
  readFileSync(new URL("../vercel.json", import.meta.url), "utf8"),
);
const assetCacheControl = deployment.headers
  .find((rule) => rule.source === "/assets/(.*)")
  ?.headers.find((header) => header.key === "Cache-Control")?.value;
assert.match(assetCacheControl, /immutable/);
for (const file of readdirSync(join(dist, "assets"), {
  recursive: true,
  withFileTypes: true,
})) {
  if (file.isDirectory()) continue;
  assert.match(file.name, /-[a-zA-Z0-9_-]{8,}\.[a-zA-Z0-9]+$/);
}
for (const rule of deployment.rewrites) {
  assert.equal(
    new RegExp(`^${rule.source}$`).test("/assets/missing.js"),
    false,
  );
}
const browser = await chromium.launch({
  executablePath: process.env.PLAYWRIGHT_CHROMIUM || undefined,
});
let requests = 0;
let graphs = 0;
let configs = 0;
let onActivity;
const server = await serveLoopbackDist({
  headers: { "Content-Security-Policy": "worker-src 'self'" },
  base,
  dist,
  assetCacheControl,
  onRequest(pathname) {
    requests++;
    onActivity?.();
    if (pathname === `${base}capability-graph.json`) graphs++;
    if (pathname === `${base}os-runtime-config.json`) configs++;
  },
});
try {
  const context = await browser.newContext();
  const checkTransport = await monitorTransport(context);
  await context.addInitScript(() => {
    navigator.serviceWorker.addEventListener("message", (event) => {
      if (event.data?.type === "OFFLINE_READY") window.offlineReady = true;
    });
  });
  const page = await context.newPage();
  let external = 0;
  let documents = 0;
  page.context().on("request", (request) => {
    const url = new URL(request.url());
    // A fresh tab without isolation headers reloads once under the worker.
    // Each actual document gets its own current deployment configuration.
    if (
      request.isNavigationRequest() &&
      !request.serviceWorker() &&
      request.frame() === page.mainFrame() &&
      url.origin === server.origin
    )
      documents++;
    if (
      ["https:", "http:"].includes(url.protocol) &&
      url.origin !== server.origin
    )
      external++;
  });
  let accounted = 0;
  const measured = new Set();
  async function measure(name, action) {
    await action();
    // SPA navigations share a document. Its load state can already be idle
    // while the service worker is still staging the selected assets.
    await new Promise((resolve, reject) => {
      const deadline = setTimeout(
        () => reject(new Error(`${name} never went idle`)),
        30_000,
      );
      let quiet;
      onActivity = () => {
        clearTimeout(quiet);
        quiet = setTimeout(() => {
          onActivity = undefined;
          clearTimeout(deadline);
          resolve();
        }, 850);
      };
      onActivity();
    });
    checkTransport();
    checkBudget(name, requests - accounted, transfers[name]);
    measured.add(name);
    accounted = requests;
  }
  await measure("boot", async () => {
    await page.goto(server.href);
    await page.waitForLoadState("networkidle");
    assert.ok(!(await page.evaluate(() => window.offlineReady)));
  });
  await measure("seal", async () => {
    await sealLocalOnly(page);
    await page.waitForFunction(() => window.offlineReady === true);
  });
  assert.ok(
    await page.evaluate(() => Boolean(navigator.serviceWorker.controller)),
    "worker did not take control",
  );
  await measure("features", () => openSettingsCategory(page, "Features"));
  for (const title of [
    "External connectors",
    "Access authority",
    "Browser-local IAM",
    "Wallet",
  ]) {
    await measure(title, () => enableCapability(page, title));
  }
  for (const section of [
    "vault/",
    "connections/",
    "access/",
    "identity/",
    "wallet/",
    "settings/",
    "activity/",
    "vault/",
  ]) {
    await measure(section, () => openSection(page, section));
  }
  await measure("lock", () => lockVault(page));
  await measure("unlock", () => unlockWithPasskey(page));
  // Observe the warmed local vault across a full 15-second refresh interval.
  await measure("idle", () => page.waitForTimeout(16_000));
  assert.deepEqual(
    [...measured].sort(),
    Object.keys(transfers).sort(),
    "Missing budgeted flow",
  );
  assert.equal(external, 0, "local journey contacted an external origin");
  console.log("documents", documents, "runtime config", configs);
  assert.ok(documents === 1 || documents === 2, "unexpected reload");
  assert.equal(configs, documents, "expected one config read per document");
  console.log("capability graph", graphs);
  assert.equal(graphs, 1, "expected one graph for this release");
  await probeTransports(page, dist, server.href);
  assert.equal(external, 0, "worker startup contacted an external origin");
  checkTransport();
  console.log("browser and isolated worker transports verified");
  await context.close();
  await verifyMobileBudgets(browser, server.href);
} finally {
  await browser.close();
  await server.close();
}
