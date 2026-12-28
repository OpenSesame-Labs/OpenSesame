import {
  ALWAYS_ON_TITLES,
  awaitCapabilitySections,
  capabilityOffSwitch,
  capabilityOnSwitch,
} from "./always-on.mjs";
import { expect } from "./patient-expect.mjs";

const BASE = "https://opensesame-labs.github.io/OpenSesame";

/** Every load locks the vault, and these suites load more than once. */
export async function unlockVault(page) {
  const field = page.getByRole("button", {
    name: "Unlock with passkey",
    exact: true,
  });
  await expect(field).toBeVisible();
  await field.press("Enter");
}

/**
 * Choose capabilities on a seeded installation, by URL and through the real
 * switch. Settings commits that switch in place.
 *
 * The sections and the consent screen this suite drives belong to
 * capabilities, and a device that has not chosen one has no such route to
 * land on (ADR 0130). A fixture cannot write the choice — a consent receipt
 * binds exposure digests and a forged one is refused — so it goes through
 * the UI. By URL rather than the rail, because this runs at 390 too, where
 * the rail lives behind the Sections drawer; and unlocking after every load,
 * because every load locks the vault. Idempotent: a row that offers no Add
 * is already approved, arrived as a dependency, or is not in this
 * distribution.
 */
export async function chooseCapabilities(context, width, titles, base = BASE) {
  const page = await context.newPage();
  await page.setViewportSize({ width, height: 900 });
  for (const title of titles) {
    // Always on (ADR 0135): in every plan, with no row to add it from.
    if (ALWAYS_ON_TITLES.has(title)) continue;
    await page.goto(`${base}/settings/features`);
    await unlockVault(page);
    await expect(page.getByTestId("features-panel")).toBeVisible();
    await awaitCapabilitySections(page);
    const add = capabilityOffSwitch(page, title);
    if ((await add.count()) > 0) {
      await add.click();
      await expect(page.getByTestId("capability-review")).toHaveCount(0);
      await expect(capabilityOnSwitch(page, title)).toHaveCount(1, {
        timeout: 20_000,
      });
    }
    // Assert the postcondition, and say what the panel said when it fails:
    // a helper that skips silently reports success for a walk that then
    // fails somewhere else entirely, which is how this took a while to
    // find. A switch still off did not take; one that is running is on.
    const notice = page.locator(".capspanel__notice");
    const state = (await notice.count())
      ? await notice.first().innerText()
      : "no notice";
    expect(
      await capabilityOffSwitch(page, title).count(),
      `${title} was not taken: ${state}`,
    ).toBe(0);
    expect(
      await capabilityOnSwitch(page, title).count(),
      `${title} is not running: ${state}`,
    ).toBe(1);
  }
  await page.close();
}
