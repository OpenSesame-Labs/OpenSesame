/**
 * The create step's scroll check, kept apart from the gate pass so neither walk
 * has to import the other (ADR 0166).
 */

/** A late layout reset should be repaired, but a person's scroll should stay. */
export async function checkLateSealScroll(page, step, check) {
  // Exercise a reset after the old correction window has elapsed.
  if (process.env.TUTORIALS_LATE_SCROLL === "1")
    await page.waitForTimeout(3000);
  const reset = await page.evaluate(() => {
    const target = document.querySelector(
      '[data-guide-targets~="unlock.create"]',
    );
    let parent = target?.parentElement;
    while (parent && parent.scrollTop === 0) parent = parent.parentElement;
    if (!parent) return false;
    parent.scrollTop = 0;
    return true;
  });
  const info = await step("unlock.create", 1);
  if (!reset) {
    check(
      Boolean(info?.visibleControl),
      "first vault: the passkey button fits without scrolling",
    );
    return;
  }
  if (!info?.visibleControl) return;
  const box = await page
    .getByRole("button", { name: "Create my vault" })
    .boundingBox();
  // On the shorter passkey form the button may remain in view. Verify
  // that a manual scroll moves it and stays there.
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  const delta = await page
    .getByRole("button", { name: "Create my vault" })
    .evaluate((button) => {
      let node = button.parentElement;
      while (node && node.scrollHeight <= node.clientHeight)
        node = node.parentElement;
      return node?.scrollTop > 2 ? -1200 : 1200;
    });
  await page.mouse.wheel(0, delta);
  const stayed = await page
    .waitForFunction(
      (before) => {
        const target = document.querySelector(
          '[data-guide-targets~="unlock.create"]',
        );
        if (
          !target ||
          Math.abs(target.getBoundingClientRect().top - before) <= 1
        ) {
          window.__sealScrollSince = null;
          return false;
        }
        window.__sealScrollSince ??= performance.now();
        return performance.now() - window.__sealScrollSince >= 300;
      },
      box.y,
      { timeout: 2000 },
    )
    .then(
      () => true,
      () => false,
    );
  check(stayed, "first vault: manual scrolling is not overridden");
}
