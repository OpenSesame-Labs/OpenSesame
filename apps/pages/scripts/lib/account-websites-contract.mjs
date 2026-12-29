import { expect } from "@playwright/test";
import { toTheList } from "./phone-vault.mjs";
import { expectInTray } from "./tray-contract.mjs";

// A loaded CI runner shares its cores with the other gates: the match worker
// has answered in well under a second on a quiet one and missed 5 s on a busy one.
const MATCH_WAIT_MS = 20_000;

export async function checkAccountWebsites(page, check) {
  const viewport = page.viewportSize();
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 800 });
    await toTheList(page);
    await page.getByRole("link", { name: "New item", exact: true }).click();
    const address = page.getByLabel("Address 1", { exact: true });
    const rule = page.getByLabel("Match rule 1", { exact: true });
    await expect(address).toBeFocused();
    await expect(address).toHaveAttribute("placeholder", "All domains");
    await expect(rule).toHaveValue("wildcard");
    await page.keyboard.type("*.example.com");
    await expect(address).toHaveValue("*.example.com");
    const geometry = await address.evaluate((node) => ({
      before:
        node.getBoundingClientRect().bottom <=
        document.getElementById("username").getBoundingClientRect().top,
      overflow: document.documentElement.scrollWidth > innerWidth,
    }));
    check(
      geometry.before && !geometry.overflow,
      `Websites precedes Username without overflow at ${width}px`,
    );
    await testSite(page, "https://app.example.com/login", "match");
    await testSite(page, "https://app.example.com.evil.test", "no-match");
    await rule.selectOption("regex");
    await address.fill("(.*\\.)?example\\.com");
    await testSite(page, "https://example.com", "match");
    await address.fill("(a+)+");
    await testSite(page, `https://${"a".repeat(60)}b.test`, "timeout");
    await address.fill("[");
    await page.getByLabel("Name", { exact: true }).fill("Pattern fixture");
    await page.getByRole("button", { name: "Save item", exact: true }).click();
    await expectInTray(page, "invalid");
    await address.fill("(.*\\.)?example\\.com");
    await page.getByRole("button", { name: "Save item", exact: true }).click();
    await expect(
      page.getByRole("link", { name: "Cancel", exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("heading", { name: "Pattern fixture", exact: true }),
    ).toBeVisible();
    await page.goBack();
    await page.getByRole("link", { name: "Cancel", exact: true }).click();
    check(
      true,
      `Wildcard, regex, lookalike rejection, timeout and save validation work at ${width}px`,
    );
    await expect(
      page.getByRole("link", { name: "New item", exact: true }),
    ).toBeVisible();
  }
  if (viewport) await page.setViewportSize(viewport);
}

async function testSite(page, value, expected) {
  await page.getByLabel("Test website", { exact: true }).fill(value);
  await page.getByRole("button", { name: "Test match", exact: true }).click();
  await expect(page.locator("form.editor output[aria-live=polite]")).toHaveText(
    expected,
    { timeout: MATCH_WAIT_MS },
  );
}
