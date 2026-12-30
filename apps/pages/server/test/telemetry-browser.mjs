import assert from "node:assert/strict";
export async function interceptReports(page, origin, store) {
  await page.route("https://relay.example/events", (route) => {
    const request = route.request();
    if (request.method() === "POST")
      assert.ok(store.record(request.postDataJSON()));
    return route.fulfill({
      status: 204,
      headers: {
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Allow-Headers": "Content-Type",
      },
    });
  });
}

export async function enterVault(page, name) {
  await page.getByRole("button", { name, exact: true }).click();
  await page.locator(".vault").waitFor();
}

/** Settings shows the opt-out, and turning reports back on keeps the type. */
async function checkSettings(page, expect) {
  await page.keyboard.press("g");
  await page.keyboard.press("s");
  await page.getByRole("link", { name: "Features", exact: true }).click();
  const section = page.locator("#feature-telemetry");
  const toggle = section.getByRole("switch");
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await section.getByLabel("Report type").selectOption("Errors only");
  await toggle.press("Enter");
  await expect(toggle).toHaveAttribute("aria-checked", "true");
}

// The hosted build uses the production origins, but routes all traffic locally.
export async function checkHostedReplay(dist) {
  const { createHarness } = await import(
    "../../scripts/lib/static-origin-harness.mjs"
  );
  const { expect } = await import("../../scripts/lib/patient-expect.mjs");
  const origin = "https://opensesame-labs.github.io";
  const base = "/OpenSesame/";
  const harness = createHarness({ origin, base, dist });
  const browser = await harness.launch();
  try {
    const { page, context } = await harness.newPage(browser);
    const reports = [];
    await context.route(
      "https://opensesame-telemetry-eight.vercel.app/events",
      (route) => {
        reports.push(route.request().postDataJSON());
        return route.fulfill({
          status: 204,
          headers: { "Access-Control-Allow-Origin": origin },
        });
      },
    );
    const open = async (tab, name) => {
      await tab.goto(origin + base, { waitUntil: "networkidle" });
      await enterVault(tab, name);
    };
    await open(page, "Try it without saving");
    const control = page.locator("#reporting-notice input");
    await expect(control).toBeChecked();
    await expect.poll(() => reports.length).toBeGreaterThan(0);
    assert.equal(reports[0].store, "supabase");
    assert.equal(reports[0].event.action, "start");
    const other = await context.newPage();
    await open(other, "Unlock");
    await expect(other.locator("#reporting-notice input")).toBeChecked();
    await page.setViewportSize({ width: 390, height: 844 });
    await control.uncheck();
    await expect(other.locator("#reporting-notice")).toBeHidden();
    await page.waitForLoadState("networkidle");
    const count = reports.length;
    for (const tab of [page, other])
      await tab.evaluate(() => window.dispatchEvent(new Event("error")));
    await other.close();
    await page.setViewportSize({ width: 1280, height: 900 });
    await open(page, "Unlock");
    await checkSettings(page, expect);
    assert.equal(reports.length, count);
    await open(page, "Unlock");
    await expect(page.locator("#reporting-notice")).toContainText(
      "Errors only",
    );
    assert.equal(reports.length, count);
  } finally {
    await browser.close();
  }
}
