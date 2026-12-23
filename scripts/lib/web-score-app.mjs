import { chromium } from "@playwright/test";
import { realVisitorChromeArgs } from "./web-score-common.mjs";

/** A score cannot pass for a static placeholder or a failed app bootstrap. */
export async function checkAppReady({
  chrome,
  targetUrl,
  noSandbox,
  browserType = chromium,
}) {
  const browser = await browserType.launch({
    executablePath: chrome,
    headless: true,
    chromiumSandbox: !noSandbox,
    args: realVisitorChromeArgs,
  });
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(targetUrl.href, {
      waitUntil: "domcontentloaded",
      timeout: 60_000,
    });
    if (await page.evaluate(() => navigator.webdriver)) {
      throw new Error("browser is not showing the default visitor experience");
    }
    const create = page.getByRole("button", {
      name: "Create my vault",
      exact: true,
    });
    await create.waitFor({ state: "visible", timeout: 60_000 });
    for (const name of ["Join a session", "Import passwords from a file"]) {
      const road = page.getByRole("button", { name });
      await road.waitFor({ state: "visible", timeout: 30_000 });
      if (
        (await road.count()) !== 1 ||
        !(await road.isVisible()) ||
        !(await road.isEnabled())
      ) {
        throw new Error(`the app did not show ${name}`);
      }
    }
    // Clicking a real control prevents a painted but inert facsimile from
    // qualifying. The context is disposable and stores no real vault.
    await page
      .getByRole("button", { name: "Choose features first", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Skip all" })
      .waitFor({ timeout: 30_000 });
    if (errors.length) throw new Error(`page error: ${errors[0]}`);
  } finally {
    await browser.close();
  }
}
