import { spawn } from "node:child_process";
import { once } from "node:events";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RESET_MODEL } from "@opensesame/cua-password-reset/control-decision";
import { type Page, chromium, expect, test } from "@playwright/test";
import { recoverySite, variants } from "./recovery-site";
import { resetFixture } from "./reset-fixture";
import { count } from "./reset-site";
import { standardSite } from "./standard-site";

function range(mode: string | undefined) {
  switch (mode) {
    case "providers":
      return [234, 248] as const;
    case "services":
      return [200, 234] as const;
    case "held-out":
      return [160, 172] as const;
    case "architectures":
      return [136, 160] as const;
    case "standard":
      return [112, 136] as const;
    case "audit":
      return [104, 112] as const;
    case "prospective":
      return [80, 104] as const;
    case "fresh":
      return [64, 80] as const;
    case "holdout":
      return [variants, variants + 16] as const;
    case "1":
      return [0, variants] as const;
    default:
      return [-1, count] as const;
  }
}
type Fixture = Awaited<ReturnType<typeof resetFixture>>;
function credentialFor(fixture: Fixture) {
  const account = {
    origin: fixture.origin,
    username: "person@example.test",
    password: fixture.initial,
  };
  if (fixture.standard)
    return {
      ...account,
      loginUrl: fixture.standard.login,
      changeUrl: fixture.standard.change,
      accountUrl: fixture.standard.account,
    };
  return {
    ...account,
    loginUrl: `${fixture.origin}/login`,
    usernameSelector: "[name=email]",
    passwordSelector: "[name=password]",
    submitSelector: "#save",
    signedInSelector: "#welcome",
    rejectedSelector: "#denied",
  };
}
async function configureCredential(page: Page, fixture: Fixture) {
  const profile = credentialFor(fixture);
  await page
    .getByText(
      fixture.standard
        ? "Detect standard forms on this site"
        : "Advanced field selectors",
      { exact: true },
    )
    .click();
  for (const [name, value] of Object.entries(profile))
    await page.locator(`#credential [name="${name}"]`).fill(value);
  await page.getByRole("button", { name: "Save credential" }).click();
  await expect(page.locator("#credentials")).toContainText(fixture.origin);
  return profile;
}
const [first, last] = range(process.env.RECOVERY_BENCH);
const recovery = first >= 0;
const build = process.env.RECOVERY_BUILD ?? ".output/chrome-mv3";
function expectReset(
  fixture: Fixture,
  idCase: number,
  tokenInvalid: boolean | undefined,
) {
  if (fixture.recover) {
    expect(tokenInvalid).toBe(true);
    expect(fixture.times.inboxRead).toBeGreaterThanOrEqual(
      fixture.times.requests ?? Infinity,
    );
    expect(fixture.times.redemptions).toBeGreaterThanOrEqual(
      fixture.times.inboxRead ?? Infinity,
    );
    expect(fixture.status()).toMatchObject({
      automaticSessions: idCase >= 212 && idCase < 220 ? idCase % 2 : 0,
    });
    expect(fixture.times.attempts).toBeGreaterThanOrEqual(
      fixture.times.changed ?? Number.POSITIVE_INFINITY,
    );
    expect(fixture.status()).toMatchObject({
      emails: 1,
      executor: "rotation-web",
    });
  }

  const status = fixture.status();
  if (idCase >= 160) expect(status).toMatchObject({ loginViews: 2 });
  if (recovery) expect(status).toMatchObject({ requests: 1, redemptions: 1 });
  if (fixture.standard) expect(status).toMatchObject({ accountViews: 1 });
  expect(status).toMatchObject({
    failure: "",
    changed: true,
    submissions: 1,
    attempts: 1,
    logins: 1,
    seq: fixture.total,
  });
}
function createFixture(idCase: number) {
  const site =
    idCase >= 112 ? standardSite : recovery ? recoverySite : undefined;
  return resetFixture(Math.max(0, idCase), site);
}
for (let idCase = first; idCase < last; idCase++)
  test(
    idCase < 0
      ? "ablated policy stops before any credential submission"
      : `MV3 reset case ${idCase}`,
    async () => {
      test.setTimeout(52000);
      const directory = await mkdtemp(join(tmpdir(), "reset-extension-"));
      const extension = join(directory, "extension");
      const fixture = await createFixture(idCase);
      try {
        await cp(build, extension, { recursive: true });
        const artifact = JSON.parse(
          await readFile(
            "../../packages/cua-password-reset/src/reset-policy.json",
            "utf8",
          ),
        );
        const workerFile = join(extension, "background.js");
        const worker = await readFile(workerFile, "utf8");
        expect(worker.includes(artifact.data)).toBe(true);
        if (idCase < 0) {
          // Same worker and claims. Remove all learned signal in this copy.
          await writeFile(
            workerFile,
            worker.replace(artifact.data, "A".repeat(artifact.data.length)),
          );
        }
        // Chrome's native grant prompt cannot be automated in headless mode.
        // Stage the scripting grant only in this disposable test installation.
        const file = join(extension, "manifest.json");
        const manifest = JSON.parse(await readFile(file, "utf8"));
        manifest.permissions.push("scripting");
        manifest.optional_permissions = undefined;
        await writeFile(file, JSON.stringify(manifest));
        const profilePath = join(directory, "profile");
        const chrome = spawn(
          process.env.PLAYWRIGHT_CHROMIUM ?? chromium.executablePath(),
          [
            "--headless=new",
            "--no-sandbox",
            "--no-first-run",
            "--disable-background-networking",
            "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
            "--no-default-browser-check",
            "--remote-debugging-port=0",
            `--user-data-dir=${profilePath}`,
            `--load-extension=${extension}`,
            "about:blank",
          ],
          { stdio: "ignore" },
        );
        try {
          const portFile = join(profilePath, "DevToolsActivePort");
          await expect
            .poll(() => readFile(portFile, "utf8").catch(() => ""))
            .toMatch(/^\d+\n/);
          const port = (await readFile(portFile, "utf8")).split("\n")[0];
          const browser = await chromium.connectOverCDP(
            `http://127.0.0.1:${port}`,
          );
          const context = browser.contexts()[0];
          if (!context) throw new Error("Missing browser context");
          const id = "andanakeegblbdembmccncgpmnfgnkhg";
          const settings = await context.newPage();
          settings.setDefaultTimeout(7000);
          await settings.goto(`chrome://extensions/?id=${id}`);
          // Chromium exposes these controls as switches in newer builds.
          const toggle = (name: string) => {
            const options = { name, exact: true };
            return settings
              .getByRole("button", options)
              .or(settings.getByRole("switch", options));
          };
          await toggle("Developer mode").click();
          await settings.locator("#allow-incognito").click();
          await expect(settings.locator("#allow-incognito")).toHaveJSProperty(
            "checked",
            true,
          );
          await expect(toggle("On, extension enabled")).toBeVisible();
          const page = await context.newPage();
          page.setDefaultTimeout(7000);
          await expect(async () => {
            await page.goto(`chrome-extension://${id}/popup.html`);
          }).toPass({ timeout: 5000 });
          await page.locator("#host").fill(fixture.base);
          await page.locator("#save").click();
          await expect(page.locator("#save-hint")).toHaveText("Address saved.");
          await expect(page.locator("#host")).toHaveValue(fixture.base);
          await expect(page.locator("#status")).toContainText(
            "Local server: connected",
          );
          await page.goto(`chrome-extension://${id}/options.html`);
          await page.locator("#token").fill("loopback-fixture");
          await page.locator("#token-save").click();
          await expect(page.locator("#hint")).toHaveText("Session saved.");
          await page.locator("#recovery-create").click();
          await expect(page.locator("#hint")).toContainText(
            "Recovery key pinned",
          );
          const profile = await configureCredential(page, fixture);
          const guided = idCase >= 234 && idCase % 2 === 1;
          let guideMs = 0;
          if (fixture.recover) {
            await page.locator("#vault-app-url").fill(fixture.base);
            await page.locator("#vault-app-save").click();
            await expect(page.locator("#vault-security-open")).toBeVisible();
            if (guided) {
              // Simulated user operates only the isolated fixture and the
              // guide. No address for requesting recovery is given to it.
              expect(new URL(fixture.origin).hostname).toBe("127.0.0.1");
              const member = await context.newPage();
              await member.goto(`${fixture.origin}/entry`);
              await member.getByLabel("Fixture password").fill(fixture.initial);
              await member.getByText("Enter test workspace").click();
              await member.getByText("Account portal").waitFor();
              await member.close();
              const began = performance.now();
              await page
                .getByLabel("Site start address")
                .fill(`${fixture.origin}/home`);
              const opened = context.waitForEvent("page", { timeout: 6000 });
              await page.getByText("Start guide", { exact: true }).click();
              const target = await opened;
              const review = page.locator("#live-review");
              for (const label of ["Account", "Settings", "Security"]) {
                await review
                  .getByRole("button", { name: label, exact: true })
                  .click();
                await review.getByText("Check next page").waitFor();
                const link = target.getByRole("button", {
                  name: label,
                  exact: true,
                });
                expect(
                  await link.evaluate(
                    (element) => element.getAnimations().length,
                  ),
                ).toBe(1);
                await link.click();
                await page.bringToFront();
                await review.getByText("Check next page").click();
              }
              await review.getByText("Use page and remember steps").click();
              await expect(page.locator("#forgot-url")).toHaveValue(
                fixture.recover.forgot,
              );
              await expect(
                page.getByText("Start guide", { exact: true }),
              ).toBeEnabled();
              await target.close();
              guideMs = Math.round(performance.now() - began);
            } else {
              await page.locator("#email-recovery summary").click();
              await page.locator("#forgot-url").fill(fixture.recover.forgot);
            }
          }
          const start = performance.now();
          if (recovery && !fixture.recover) {
            const user = await context.newPage();
            await user.goto(`${fixture.origin}/forgot`);
            await user.getByRole("textbox").fill(profile.username);
            await user.getByRole("button").click();
            await expect(user.getByText("Check your inbox")).toBeVisible();
            await user.goto(`${fixture.origin}/mailbox`);
            await user.getByRole("link").click();
            await expect(user.getByText("Recovery approved")).toBeVisible();
            await user.close();
          }
          const armed = performance.now();
          const startTime = Date.now();
          await page
            .locator(fixture.recover ? "#request-reset" : "#drive-arm")
            .click();
          if (fixture.recover) {
            await page
              .getByRole("button", { name: "Allow site access" })
              .click();
            await fixture.waitForRedemption(15000);
            await page
              .getByRole("button", { name: "I verified the account" })
              .click();
          }
          // Detach before the worker opens its private window. A debugger
          // attached to the regular profile can stall private targets.
          await browser.close();
          await fixture.waitForFinish(38000);
          const ms = Math.round(performance.now() - start);

          if (idCase < 0) {
            expect(fixture.status()).toMatchObject({
              seq: 4,
              failure: "failed fill_credential",
              submissions: 0,
              attempts: 0,
              changed: false,
            });
            return;
          }
          const armedMs = Math.round(performance.now() - armed);
          const tokenInvalid = await fixture.recover?.audit();
          console.log(
            JSON.stringify({
              model: RESET_MODEL,
              recovery,
              standard: !!fixture.standard,
              armedMs,
              guideMs,
              extensionRecovery: !!fixture.recover,
              tokenInvalid,
              transport: "MV3",
              timings: Object.fromEntries(
                Object.entries(fixture.times).map(([k, v]) => [
                  k,
                  v - startTime,
                ]),
              ),
              idCase,
              ms,
              ...fixture.status(),
            }),
          );
          if (idCase >= 168 && idCase < 200) {
            expect(fixture.status()).toMatchObject({
              failure: "failed generate_candidate",
              changed: false,
              submissions: 0,
              attempts: 0,
              loginViews: 1,
            });
            return;
          }
          expectReset(fixture, idCase, tokenInvalid);
          if (guided) {
            expect(fixture.times.workspace).toBeLessThan(
              fixture.times.menu ?? 0,
            );
            expect(fixture.times.menu).toBeLessThan(
              fixture.times.requests ?? 0,
            );
          }
        } finally {
          if (chrome.exitCode === null && !chrome.signalCode) {
            const exited = once(chrome, "exit");
            chrome.kill();
            await exited;
          }
        }
      } finally {
        await fixture.close();
        await rm(directory, { recursive: true, force: true, maxRetries: 5 });
      }
    },
  );
