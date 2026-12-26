// Native CTAP2.1 WebAuthn walks: real PRF success, unsupported-PRF fallback,
// and a browser with WebAuthn absent. The older stub helper remains for its
// separate fixture test.
import {
  addVirtualAuthenticator,
  stubPrfResults,
} from "./auth-flow-harness.mjs";
import { openDeviceKeyForm, remindMeLater } from "./front-door.mjs";
import { waitOpen } from "./pages-journey.mjs";
import { expect } from "./patient-expect.mjs";
import { AUTHENTICATOR } from "./quorum-browser-rig.mjs";
import {
  checkTutorialNextBlocked,
  tutorialStepChecker,
  waitForSecurityKey,
} from "./tutorial-measure.mjs";
import { readStep, startTutorial } from "./tutorial-walk.mjs";

export async function addTutorialAuthenticator(context, page, prf) {
  const cdp = await context.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      ...AUTHENTICATOR,
      transport: "internal",
      hasResidentKey: true,
      hasPrf: prf,
    },
  });
}

async function startStandalonePasskey(page, env) {
  const { check, phone, out, width } = env;
  await startTutorial(page, "gate.unlock.passkey");
  const step = tutorialStepChecker(
    page,
    check,
    phone,
    3,
    "passkey guide",
    readStep,
    {
      out,
      width,
      keepShots: process.env.TUTORIALS_SHOTS === "1",
    },
  );
  await step("", 1);
  await page.locator(".coach__btn--go").click();
  await step("unlock.passkey", 2);
  await page.locator(".coach__btn--go").click();
  await step("unlock.seal-actions", 3);
  await checkTutorialNextBlocked(page, check, page.locator(".coach__btn--go"));
  return step;
}

/** The passkey-only create door. Unit tests require the seal heading to be absent here. */
function createDoorHeading(page) {
  return page.getByRole("heading", { name: "Create your vault", exact: true });
}

/**
 * The old seal card ("Seal with a passkey"). First-run create does not show
 * it. Unit tests require it to be absent on the create door.
 */
function sealHeading(page) {
  return page.getByRole("heading", {
    name: "Seal with a passkey",
    exact: true,
  });
}

/** The standalone guide leaves before a passkey seals, and offers no PIN. */
export async function walkStandalonePinFallback(page, env) {
  await startStandalonePasskey(page, env);
  await addTutorialAuthenticator(page.context(), page, false);
  await page.getByRole("button", { name: "Create vault with passkey" }).click();
  await waitForSecurityKey(page, {
    out: env.out,
    width: env.width,
    label: "passkey guide",
    keepShots: process.env.TUTORIALS_SHOTS === "1",
  });
  // A password or PIN never seals the header. The guide has no PIN fields
  // to fill; leaving now keeps the vault unopened.
  env.check(
    (await page.getByRole("tab", { name: "PIN", exact: true }).count()) === 0,
    "passkey guide: no PIN seal",
  );
  env.check(
    (await page.getByLabel("Device PIN", { exact: true }).count()) === 0,
    "passkey guide: no device PIN field",
  );
  await page.getByRole("button", { name: "Exit tutorial" }).click();
  await page.locator(".coach").waitFor({ state: "detached" });
  // The guide opened the create door and left before a passkey sealed.
  // That door stays up, the seal card does not, and the vault stays closed.
  const opened = await page
    .getByRole("button", { name: "Lock vault" })
    .locator("visible=true")
    .count();
  env.check(
    opened === 0 &&
      (await createDoorHeading(page).isVisible()) &&
      !(await sealHeading(page).isVisible()),
    "passkey guide: exiting before sealing leaves the vault unopened",
  );
}

/** A passkey can complete the standalone guide without drawing PIN controls. */
export async function verifyStandalonePasskeySuccess(env) {
  const { page, context } = await env.newPage(env.width);
  try {
    await page.goto(`${env.origin}${env.base}`, { waitUntil: "networkidle" });
    await openDeviceKeyForm(page);
    await addTutorialAuthenticator(context, page, true);
    await startStandalonePasskey(page, env);
    await page
      .getByRole("button", { name: "Create vault with passkey" })
      .click();
    await waitOpen(page);
    await remindMeLater(page);
    await page.locator(".coach").waitFor({ state: "detached", timeout: 15000 });
    env.check(
      true,
      "passkey guide: successful sealing opens the vault and closes the guide",
    );
  } finally {
    await context.close();
  }
}

async function reachSealScreen(page, ORIGIN, BASE) {
  await page.goto(`${ORIGIN}${BASE}`, { waitUntil: "networkidle" });
  await openDeviceKeyForm(page);
  await createDoorHeading(page).first().waitFor({ timeout: 15000 });
}

async function unlockWithPasskey(page, check, snap, stepName) {
  const unlocked = async () =>
    page
      .getByRole("link", { name: "New item", exact: true })
      .waitFor({ timeout: 20000 })
      .then(
        () => true,
        () => false,
      );
  await page.getByRole("button", { name: "Unlock with passkey" }).click();
  check(await unlocked(), `${stepName}: Unlock with passkey opened the vault`);
  await snap(page, `${stepName}-unlocked-again`);
}

export async function passkeyJourneys(context) {
  await passkeyPrfJourney(context);
  for (const protocol of ["ctap2", "ctap2_1"]) {
    await passkeyNoPrfJourney(context, protocol);
  }
}

async function passkeyPrfJourney({
  browser,
  newPage,
  check,
  snap,
  setStep,
  lock,
  ORIGIN,
  BASE,
}) {
  // ---- 4: PRF results stubbed — seal and unlock with a passkey
  setStep("4-passkey-prf");
  const { page, context } = await newPage(browser);
  await stubPrfResults(page);
  await addVirtualAuthenticator(context, page, "ctap2_1");
  await reachSealScreen(page, ORIGIN, BASE);
  const sealed = await snap(page, "4-passkey-seal-screen");
  check(
    (await page
      .getByRole("tab", { name: "Passkey" })
      .getAttribute("aria-selected")) === "true",
    "the passkey tab leads the first-run seal",
  );
  check(
    sealed.includes("Next, you can save a recovery key."),
    "the seal copy says what to do about a lost passkey",
  );
  await page.getByRole("button", { name: "Create vault with passkey" }).click();
  const inside = await page
    .getByRole("link", { name: "New item", exact: true })
    .waitFor({ timeout: 20000 })
    .then(
      () => true,
      () => false,
    );
  check(inside, "Create vault with passkey landed inside the app");
  await snap(page, "4-passkey-sealed");
  await remindMeLater(page);
  await lock(page);
  const locked = await snap(page, "4-passkey-locked");
  check(/^Unlock$/m.test(locked), "lock lands on Unlock");
  check(
    (await page.getByRole("tab", { name: "Passkey" }).count()) === 1,
    "the passkey tab is offered on the locked screen",
  );
  await unlockWithPasskey(page, check, snap, "4-passkey-prf");
  await context.close();
}

async function passkeyNoPrfJourney(
  { browser, newPage, check, snap, setStep, ORIGIN, BASE },
  protocol,
) {
  // ---- 5: PRF off — the seal steps past to the Security key road
  setStep(`5-passkey-no-prf-${protocol}`);
  const { page, context } = await newPage(browser);
  await addVirtualAuthenticator(context, page, protocol);
  await reachSealScreen(page, ORIGIN, BASE);
  check(
    (await page
      .getByRole("tab", { name: "This device" })
      .getAttribute("aria-selected")) === "true",
    "the device road leads the passkey seal",
  );
  await page.getByRole("button", { name: "Create vault with passkey" }).click();
  const steppedPast = await expect(
    page.getByRole("tab", { name: "Security key" }),
  )
    .toHaveAttribute("aria-selected", "true")
    .then(
      () => true,
      () => false,
    );
  check(steppedPast, "the seal stepped past to the Security key road");
  check(
    (await page.locator(".notice-corner .notice-card--err").count()) === 0,
    "no error card — stepping past is not a failure",
  );
  check(
    (await page.getByRole("dialog", { name: "Notifications" }).count()) === 0,
    "the tray sheet stays closed — the caret keeps its field",
  );
  check(
    (await createDoorHeading(page).count()) === 1,
    "still on the passkey create door",
  );
  check(
    (await sealHeading(page).count()) === 0,
    "the create door does not show Seal with a passkey",
  );
  check(
    /cannot protect a vault/.test(
      (await page.locator(".unlock__said").textContent()) ?? "",
    ),
    "the form says why in a plain line",
  );
  await snap(page, `5-passkey-no-prf-${protocol}`);
  await context.close();
}
