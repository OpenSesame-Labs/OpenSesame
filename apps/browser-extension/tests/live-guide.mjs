// Test-only Chrome installation. The site owns all session and menu actions.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";

const session = randomUUID();
let challenge = false;
let screens = 0;
const site = createServer((req, res) => {
  const send = (html) =>
    res
      .writeHead(200, {
        "content-type": "text/html",
        "cache-control": "no-store",
      })
      .end(html);
  if (req.url === "/enter" && req.method === "POST") {
    res.setHeader(
      "set-cookie",
      `fixture=${session}; HttpOnly; Path=/; SameSite=Strict`,
    );
    return send("Signed in");
  }
  if (req.headers.cookie !== `fixture=${session}`)
    return send(
      '<form action="/enter" method="post"><button>Enter test account</button></form>',
    );
  if (req.url === "/member" || req.url === "/preferences") {
    screens++;
    return send(`<main aria-busy="true"></main><script>
    const main = document.querySelector("main");
    const draw=(name,fn)=>{
      main.removeAttribute("aria-busy");
      main.innerHTML='<nav><button>'+name+'</button><button>Help</button></nav>';
      main.querySelector("button").onclick=fn;
    };
    setTimeout(()=>{
      if(location.pathname==="/member")draw("My account",()=>draw("Settings",()=>location.assign("/preferences")));
      else if(${challenge})main.innerHTML="<h1>Verify you are human</h1><nav><button>Security</button></nav>";
      else draw("Security",()=>main.innerHTML='<form><input type=password autocomplete=new-password></form>');
    },280);
    </script>`);
  }
  res.writeHead(404).end();
});
site.listen(0, "127.0.0.1");
await once(site, "listening");
const origin = `http://127.0.0.1:${site.address().port}`;
const directory = await mkdtemp(join(tmpdir(), "live-menu-"));
const extension = join(directory, "extension");
let context;
try {
  await cp(".output/chrome-mv3", extension, { recursive: true });
  // Headless Chrome cannot operate the OS grant prompt.
  const file = join(extension, "manifest.json");
  const manifest = JSON.parse(await readFile(file, "utf8"));
  manifest.permissions.push(...manifest.optional_permissions);
  delete manifest.optional_permissions;
  await writeFile(file, JSON.stringify(manifest));
  context = await chromium.launchPersistentContext(join(directory, "profile"), {
    executablePath: process.env.PLAYWRIGHT_CHROMIUM,
    channel: "chromium",
    args: [
      `--disable-extensions-except=${extension}`,
      `--load-extension=${extension}`,
    ],
  });
  const worker =
    context.serviceWorkers()[0] ??
    (await context.waitForEvent("serviceworker"));
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  page.on("pageerror", (e) => console.error(e.message));
  const user = await context.newPage();
  await user.goto(origin);
  await user.getByText("Enter test account").click();
  await user.getByText("Signed in").waitFor();
  const review = page.locator("#live-review");
  for (const phase of ["cold", "replay", "challenge"]) {
    challenge = phase === "challenge";
    await page.goto(
      `chrome-extension://${new URL(worker.url()).host}/options.html`,
    );
    await page.getByLabel("Site start address").fill(`${origin}/member`);
    const pending = context.waitForEvent("page", { timeout: 8000 });
    await page
      .getByRole("button", { name: "Start guide", exact: true })
      .click();
    const target = await pending;
    for (const label of ["My account", "Settings", "Security"]) {
      if (label === "Security" && challenge) {
        await review.getByText(/Guide paused/).waitFor();
        assert.equal(
          await target.evaluate(() => document.getAnimations().length),
          0,
        );
        break;
      }
      const choice = review.getByRole("button", { name: label, exact: true });
      await choice.waitFor();
      if (phase === "replay")
        assert.ok(
          (await review.innerText()).includes(`Saved suggests ${label}`),
        );
      await choice.click();
      await review
        .getByRole("button", { name: "Check next page", exact: true })
        .waitFor();
      const control = target.getByRole("button", { name: label });
      assert.ok(
        await control.evaluate((el) => el.getAnimations().length === 1),
      );
      // Only the simulated person operates the site's interactive controls.
      await control.click();
      await page.bringToFront();
      await review
        .getByRole("button", { name: "Check next page", exact: true })
        .click();
    }
    if (!challenge) {
      await review
        .getByRole("button", { name: "Remember these steps", exact: true })
        .click();
      await review.getByText(/Route saved/).waitFor();
    }
    await target.close();
    console.log(phase, "passed");
  }
  assert.equal(screens, 6);
} finally {
  await context?.close();
  site.close();
  await rm(directory, { recursive: true, force: true });
}
