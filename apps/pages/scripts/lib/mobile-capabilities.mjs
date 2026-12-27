import {
  ALWAYS_ON_TITLES,
  awaitCapabilitySections,
  capabilityOffSwitch,
  capabilityOnSwitch,
} from "./always-on.mjs";
import { openSessionSection } from "./session-section.mjs";

/**
 * Choose capabilities from Settings › Features, at whatever width this
 * walk is running: a phone reaches sections through the drawer, a tablet
 * through the rail. Every control is tapped, because this is the touch gate.
 */
export async function chooseCapabilitiesHere(
  page,
  titles,
  { harness, openTab },
) {
  const openSettings = async () => {
    const drawerKey = page.getByRole("button", { name: "Sections" }).first();
    if (await drawerKey.count()) {
      await openTab(page, "Settings");
      return;
    }
    await openSessionSection(page, "Settings");
    await page.waitForTimeout(700);
  };
  for (const title of titles) {
    // Always on (ADR 0135): in every plan, with no row to add it from.
    if (ALWAYS_ON_TITLES.has(title)) continue;
    await openSettings();
    await page.waitForTimeout(500);
    const tab = page.getByRole("link", { name: "Features", exact: true });
    if ((await tab.count()) === 0) {
      harness.check(false, "settings has no Features tab");
      return;
    }
    await tab.tap();
    await page.waitForTimeout(700);
    await awaitCapabilitySections(page);
    const add = capabilityOffSwitch(page, title);
    if ((await add.count()) === 0) continue;
    await add.tap();
    const enabled = capabilityOnSwitch(page, title);
    const review = page.getByTestId("capability-review");
    // Applying a plan can outlast the switch animation on a busy device.
    await enabled
      .or(review)
      .first()
      .waitFor({ state: "attached", timeout: 15_000 });
    if ((await review.count()) !== 0) {
      harness.check(false, `${title}: the switch opened a review`);
      return;
    }
    if ((await enabled.count()) !== 1) {
      harness.check(
        false,
        `${title}: the switch did not turn the capability on`,
      );
      return;
    }
  }
}
