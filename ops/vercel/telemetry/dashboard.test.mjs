import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const files = JSON.parse(
  execFileSync(
    process.execPath,
    [fileURLToPath(new URL("package-release.mjs", import.meta.url)), "replays"],
    { encoding: "utf8" },
  ),
);
const app = Object.fromEntries(files.map((f) => [f.file, f.data]));
test("operator controls and replay work in the protected release bundle", async (t) => {
  const browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM,
  });
  t.after(() => browser.close());
  const p = await browser.newPage({ viewport: { width: 390, height: 850 } });
  const at = "https://dashboard.example/";
  p.setDefaultTimeout(12000);
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  const requests = [];
  let status = "missing",
    rows = [],
    other = [];
  await routeDashboard(
    p,
    at,
    requests,
    other,
    () => status,
    () => rows,
  );
  const click = (name) => p.getByRole("button", { name, exact: true }).click();
  await setupPreferences(p, at, requests, click);
  status = "ok";
  await p.reload();
  await p.getByText(/Connected · 0/).waitFor();
  assert.equal(requests.at(-1), "?minutes=5&limit=25&store=upstash");
  assert.equal(await p.getByLabel("Time range").inputValue(), "5");
  await p.evaluate(() => (window.permission = "granted"));
  for (const name of [
    "Refresh",
    "Pause reads",
    "Start notifications",
    "Play",
    "Restart",
  ]) {
    await assertIcon(p, name);
  }
  await click("Start notifications");
  await assertIcon(p, "Stop notifications");
  await p.getByText(/Monitoring this tab/).waitFor();
  await p.waitForFunction(() => !document.querySelector("#refresh").disabled);
  await p.waitForFunction(() => !document.querySelector("#refresh").disabled);
  assert.ok(await p.getByLabel("Notify me about").isDisabled());
  assert.ok(await p.getByLabel("Time range").isDisabled());
  const now = await p.evaluate(() => Date.now());
  rows = [{ id: "00000000-0000-4000-8000-000000000001", start: now }];
  await p.clock.fastForward(121000);
  await p.getByText(/Connected · 1/).waitFor();
  assert.deepEqual(await p.evaluate(() => window.alerts), [
    ["OpenSesame relay", "New sessions are available."],
  ]);
  await p.locator("#sessions button").click();
  await p.getByText("settings", { exact: true }).waitFor();
  await p.clock.pauseAt(new Date(await p.evaluate(() => Date.now() + 1000)));
  await click("Play");
  await assertIcon(p, "Pause");
  await p.clock.runFor(300);
  await p.clock.resume();
  await p.locator("#events li:last-child[aria-current]").waitFor();
  await assertIcon(p, "Play");
  await p.setViewportSize({ width: 1280, height: 960 });
  await click("Stop notifications");
  const count = requests.length;
  await p.clock.fastForward(600000);
  assert.equal(requests.length, count);
  await click("Start notifications");
  await p.waitForFunction(() => !document.querySelector("#refresh").disabled);
  status = "throttle";
  await p.clock.fastForward(301000);
  await p.getByText(/Storage is busy/).waitFor();
  await p.getByRole("button", { name: "Start notifications" }).waitFor();
  assert.equal(await p.evaluate(() => window.alerts.length), 2);
  const idle = requests.length;
  await p.clock.fastForward(600000);
  assert.equal(requests.length, idle);
  status = "ok";
  rows = [];
  await click("Start notifications");
  await assertIcon(p, "Stop notifications");
  await p.getByText(/Monitoring this tab/).waitFor();
  await p.waitForFunction(() => !document.querySelector("#refresh").disabled);
  const last = requests.length;
  await p.clock.fastForward(1801000);
  await p.getByRole("button", { name: "Start notifications" }).waitFor();
  assert.equal(requests.length, last);
  await click("Pause reads");
  await p.getByText(/Replay access paused/).waitFor();
  await p.reload();
  await p.getByText(/Replay access paused/).waitFor();
  assert.equal(requests.length, last);
  assert.ok(
    await p.getByRole("button", { name: "Start notifications" }).isDisabled(),
  );

  rows = [
    {
      id: "00000000-0000-4000-8000-000000000002",
      start: await p.evaluate(() => Date.now()),
    },
  ];
  await click("Connect Supabase");
  await p.getByText(/Connected · 1/).waitFor();
  assert.equal(requests.at(-1), "?minutes=5&limit=25&store=supabase");
  await p.locator("#sessions button").click();
  await p.getByText("settings", { exact: true }).waitFor();
  assert.equal(requests.at(-1), "?store=supabase");
  assert.deepEqual(other, []);
  assert.deepEqual(errors, []);
});
async function routeDashboard(p, at, requests, other, status, rows) {
  await p.addInitScript(() => {
    window.alerts = [];
    window.permission = "denied";
    window.asks = 0;
    window.Notification = class {
      static async requestPermission() {
        window.asks++;
        return window.permission;
      }
      constructor(title, opts) {
        window.alerts.push([title, opts.body]);
      }
    };
  });
  await p.clock.install();
  await p.route("**/*", (route) => {
    const req = route.request(),
      url = new URL(req.url());
    if (`${url.origin}/` !== at) {
      other.push(url.origin);
      return route.abort();
    }
    if (url.pathname === "/api/replays") {
      if (url.search === "?providers=1")
        return route.fulfill({
          json: status() === "missing" ? ["upstash"] : ["upstash", "supabase"],
        });
      requests.push(url.search);
      if (status() === "missing")
        return route.fulfill({
          status: 503,
          headers: { "x-relay-storage": "unconfigured" },
          json: {},
        });
      if (status() === "throttle")
        return route.fulfill({ status: 429, json: {} });
      if (req.method() === "POST")
        return route.fulfill({
          json: [
            { screen: "vault", action: "start", elapsed: 0, ready: 200 },
            { screen: "settings", action: "click", elapsed: 100 },
          ],
        });
      return route.fulfill({ json: rows() });
    }
    const html = url.pathname === "/";
    return route.fulfill({
      contentType: html ? "text/html" : "text/javascript",
      body: app[html ? "public/index.html" : "public/viewer.js"],
    });
  });
}
async function setupPreferences(p, at, requests, click) {
  await p.goto(at);
  await p.getByText(/Storage unavailable/).waitFor();
  assert.equal(
    await p.getByRole("button", { name: "Connect Supabase" }).count(),
    0,
  );
  assert.equal(await p.getByText(/RELAY_TOKEN|supabase.sql/).count(), 0);
  assert.equal(
    await p.evaluate(() => document.documentElement.scrollWidth),
    390,
  );
  assert.equal(await p.evaluate(() => window.asks), 0);
  await p.clock.fastForward(300000);
  assert.equal(requests.length, 1);
  await click("Start notifications");
  await p.getByText(/Allow notifications/).waitFor();
  await p.getByText("Session filters").click();
  await p.getByLabel("Time range").selectOption("5");
  await p.getByLabel("Maximum sessions").selectOption("25");
  await p.waitForFunction(() => !document.querySelector("#refresh").disabled);
  await p.getByText("Saved in this browser.").waitFor();
  assert.ok(
    (
      await p.evaluate(() => localStorage.getItem("relay.preferences"))
    ).startsWith("osc2."),
  );
}

async function assertIcon(page, name) {
  const key = page.getByRole("button", { name, exact: true });
  assert.equal(await key.getAttribute("title"), name);
  assert.equal((await key.textContent()).trim(), "");
  assert.ok(
    await key.locator('svg[aria-hidden="true"] path').getAttribute("d"),
  );
}
