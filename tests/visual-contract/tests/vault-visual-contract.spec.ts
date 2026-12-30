/**
 * Visual contract for the six tests/visual-contract/baselines baselines, reproduced
 * against a live apps/pages build/preview (see ../playwright.config.ts).
 *
 * The flow is the one a first visitor walks today (ADR 0090, ADR 0115,
 * ADR 0232):
 *  - apps/pages/src/app-root.tsx            (the gate before the shell)
 *  - apps/pages/src/screens/FrontDoor.tsx   (.door: the page that makes a vault,
 *                                            with the other ways as links)
 *  - apps/pages/src/screens/UnlockScreen.tsx (.unlock__card, authenticator choice)
 *  - apps/pages/src/sections/VaultSection.tsx (.vault after sealing)
 *
 * Every test gets a fresh Playwright browser context, so apps/pages always
 * sees a true first run: no vault and no setup record, so the create page.
 * The device-key form selects the passkey method.
 *
 * Pages calls no backend by default (ADR 0090: every settings default is
 * empty), so nothing here is mocked. Instead any request that leaves the
 * preview origin, and any uncaught page error, fails the test: a capture of
 * a screen that tried to reach a service is not a capture of the product.
 */

import type { Locator, Page, TestInfo } from "@playwright/test";
import { expect, test } from "@playwright/test";
import { captureAndVerify } from "../src/compare.js";

async function settleFonts(page: Page): Promise<void> {
  await page.evaluate(() => document.fonts.ready);
}

/** Requests that left the preview origin, and uncaught page errors. */
const strays = new WeakMap<Page, string[]>();

test.beforeEach(async ({ page, baseURL }) => {
  // Hold cipher plates still: settled shimmer exceeds the pixel budget on CI.
  await page.emulateMedia({ reducedMotion: "reduce" });
  const origin = new URL(baseURL ?? "http://127.0.0.1").origin;
  const seen: string[] = [];
  strays.set(page, seen);
  page.on("request", (request) => {
    const url = request.url();
    if (/^(data|blob):/.test(url)) return;
    if (new URL(url).origin !== origin) seen.push(`request ${url}`);
  });
  page.on("pageerror", (error) => seen.push(`pageerror ${error.message}`));
  await page.addInitScript(() => {
    const style = document.createElement("style");
    style.textContent =
      "*, *::before, *::after { animation: none !important; transition: none !important; }";
    const mount = () => document.head.append(style);
    if (document.head) mount();
    else document.addEventListener("DOMContentLoaded", mount, { once: true });
  });
});

test.afterEach(({ page }) => {
  expect(strays.get(page) ?? [], "the screen reached past Pages").toEqual([]);
});

/**
 * Capture `name` while `landmark` is on screen, before and after, so a
 * screenshot of a page that went away mid-capture can never be compared (a
 * near-empty screen passes a mostly-empty baseline inside the budget).
 */
async function capture(
  page: Page,
  landmark: Locator,
  name: string,
  testInfo: TestInfo,
): Promise<void> {
  await expect(landmark).toBeVisible();
  // The pointer rests where the journey last clicked and would light up
  // whatever control the next layout puts under it.
  await page.mouse.move(0, 0);
  await settleFonts(page);
  await captureAndVerify(page, name, testInfo);
  await expect(landmark).toBeVisible();
}

/** The front door of an empty device (ADR 0115), settled. */
async function openFrontDoor(page: Page): Promise<void> {
  await page.goto("/");
  await page.locator(".door .unlock__card").waitFor({ state: "visible" });
  // The canvas cipher runs on requestAnimationFrame, independently of CSS
  // animation rules. Capture its completed letters, never random hex cells.
  await expect(page.locator(".door .cipher-wordmark--settled")).toBeVisible();
}

/** The device-key road: seal a first vault with a passkey (ADR 0235). */
async function openLocalOnlySeal(page: Page): Promise<void> {
  await openFrontDoor(page);
  await page.getByRole("button", { name: "Choose a passkey device" }).click();
  await expect(
    page.getByRole("tab", { name: "Password", exact: true }),
  ).toHaveCount(0);
  await expect(page.getByRole("tab", { name: "PIN", exact: true })).toHaveCount(
    0,
  );
  await expect(
    page.getByRole("tab", { name: "Passkey", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
}

/**
 * The notice the seal raised leaves the bell. No walkthrough offer arrives
 * above the page: the empty vault makes that offer itself (ADR 0232).
 */
async function settleVault(page: Page): Promise<void> {
  await expect(
    page.locator(".vault").getByRole("button", { name: "Walk me through it" }),
  ).toHaveCount(1);
  await expect(
    page.getByRole("button", { name: "Notifications — none", exact: true }),
  ).toBeVisible();
}

async function completeFirstRunSeal(
  page: Page,
  mobile: boolean,
): Promise<void> {
  await openLocalOnlySeal(page);

  const seal = page.getByRole("button", {
    name: "Create vault with passkey",
    exact: true,
  });
  const session = await page.context().newCDPSession(page);
  await session.send("WebAuthn.enable");
  await session.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      ctap2Version: "ctap2_1",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      hasPrf: true,
      automaticPresenceSimulation: true,
    },
  });
  await expect(seal).toBeEnabled();
  await seal.click();
  await page.getByRole("button", { name: "Remind me later" }).click();
  await page
    .getByRole("dialog", { name: "Back up your vault" })
    .getByRole("button", { name: "Skip external backup", exact: true })
    .click();
  await expect(
    page.getByRole("dialog", { name: "Back up your vault" }),
  ).toHaveCount(0);

  await page.locator(".vault").waitFor({ state: "visible" });
  await expect(
    page.getByRole("button", { name: "Lock vault", exact: true }),
  ).toBeVisible();
  const empty = page.getByRole("heading", {
    name: "Your vault is empty",
    exact: true,
    includeHidden: true,
  });
  await expect(empty).toHaveCount(1);
  if (mobile) {
    // Main's phone landing draws its section tree; the empty list stays mounted behind it.
    await expect(empty).toBeHidden();
    const sections = page.getByRole("tree", { name: "Sections", exact: true });
    await expect(sections).toBeVisible();
    await expect(
      sections.getByRole("treeitem", { name: "Vault", exact: true }),
    ).toHaveAttribute("aria-expanded", "true");
    await expect(
      sections.getByRole("treeitem", { name: "all", exact: true }),
    ).toHaveAttribute("aria-selected", "true");
    // The tree adds a vault; the item button belongs to the list alone.
    await expect(
      page.getByRole("link", { name: "New vault", exact: true }),
    ).toBeVisible();
    await sections.getByRole("treeitem", { name: "all", exact: true }).click();
    await page
      .locator(".vault[data-pane='list']")
      .waitFor({ state: "visible" });
    await expect(empty).toBeVisible();
    await expect(
      page.getByRole("link", { name: "New item", exact: true }),
    ).toBeVisible();
  } else {
    await expect(empty).toBeVisible();
  }
  await settleVault(page);
}

test.describe("Pages visual contract", () => {
  test("pages: front door on a fresh device", async ({ page }, testInfo) => {
    await openFrontDoor(page);
    await expect(page.locator("input[type=password]")).toHaveCount(0);
    // One form and nothing in front of it (ADR 0090, ADR 0232); the guest
    // road is load-bearing (AGENTS.md §5) and is a link under it.
    await expect(
      page.getByRole("button", { name: "Create my vault", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Join a session" }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Try it without saving", exact: true }),
    ).toBeVisible();
    await capture(
      page,
      page.locator(".door .unlock__card"),
      `pages-${testInfo.project.name}`,
      testInfo,
    );
  });

  test("vault-unlock: first-run passkey form, settled", async ({
    page,
  }, testInfo) => {
    await openLocalOnlySeal(page);
    await expect(
      page.getByRole("heading", { name: "Use a passkey" }),
    ).toBeVisible();
    await expect(page.locator("input[type=password]")).toHaveCount(0);

    await expect(
      page.getByRole("button", {
        name: "Create vault with passkey",
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      page.locator(".unlock__hero-wordmark.cipher-wordmark--settled"),
    ).toBeVisible();
    await capture(
      page,
      page.getByRole("button", { name: "Create vault with passkey" }),
      `vault-unlock-${testInfo.project.name}`,
      testInfo,
    );
  });

  test("vault-list: vault landing page after sealing", async ({
    page,
    isMobile,
  }, testInfo) => {
    await completeFirstRunSeal(page, isMobile ?? false);
    await capture(
      page,
      page.locator(".vault"),
      `vault-list-${testInfo.project.name}`,
      testInfo,
    );
  });
});
