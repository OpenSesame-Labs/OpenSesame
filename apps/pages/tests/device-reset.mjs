// Run from apps/pages with Playwright's browsers installed. No external sites.
import assert from "node:assert/strict";
import { build } from "esbuild";
import { chromium, firefox, webkit } from "playwright";

const { outputFiles } = await build({
  stdin: {
    resolveDir: process.cwd(),
    loader: "tsx",
    contents: `
    import {createRoot} from "react-dom/client";
    import {MemoryRouter} from "react-router";
    import {DeviceReset} from "./src/sections/vault/DeviceReset.tsx";
    import "./src/styles.css";
    import "./src/sections/vault.css";
    const item={id:"login",kind:"account",uris:[
      "https://my.long.account.example/login?private=true",
      "https://my.long.account.example/other",
      "http://unsafe.example", "https://user@unsafe.example"
    ].map(uri=>({uri}))};
    createRoot(document.querySelector("main")).render(<MemoryRouter>
      <DeviceReset item={item}/>
    </MemoryRouter>);`,
  },
  bundle: true,
  jsx: "automatic",
  write: false,
  outdir: "out",
  loader: { ".woff2": "empty" },
});
for (const [name, engine, executablePath] of [
  ["Chrome", chromium, process.env.PLAYWRIGHT_CHROMIUM],
  ...(process.env.BRAVE ? [["Brave", chromium, process.env.BRAVE]] : []),
  ["Firefox", firefox],
  ["WebKit", webkit],
]) {
  const browser = await engine.launch({ executablePath });
  try {
    for (const width of [320, 390, 430]) {
      const context = await browser.newContext({
        viewport: { width, height: 740 },
        hasTouch: true,
        isMobile: engine !== firefox,
      });
      await context.route("**/*", (route) =>
        route.fulfill({
          contentType: "text/html",
          body: '<meta name="viewport" content="width=device-width,initial-scale=1"><main class="detail"></main>',
        }),
      );
      const page = await context.newPage();
      page.setDefaultTimeout(5000);
      await page.goto("https://vault.example/");
      await loadGuide(page);
      await page.locator("summary").tap();
      const links = page.getByRole("link");
      assert.equal(await links.count(), 2);
      assert.equal(
        await links.last().getAttribute("href"),
        "/vault/login/edit",
      );
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
      for (const link of await links.all())
        assert.ok((await link.boundingBox()).height >= 44);
      const [site] = await Promise.all([
        context.waitForEvent("page", { timeout: 5000 }),
        links.first().tap(),
      ]);
      await site.waitForLoadState();
      assert.equal(site.url(), "https://my.long.account.example/");
      assert.ok(
        await site.evaluate(() => !window.opener && !document.referrer),
      );
      await site.close();
      await page.locator("summary").tap();
      assert.equal(await links.count(), 0);
      await context.close();
      console.log(name, width, "passed");
    }
  } finally {
    await browser.close();
  }
}

async function loadGuide(page) {
  for (const file of outputFiles) {
    if (file.path.endsWith(".js"))
      await page.addScriptTag({ content: file.text });
    else await page.addStyleTag({ content: file.text });
  }
}
